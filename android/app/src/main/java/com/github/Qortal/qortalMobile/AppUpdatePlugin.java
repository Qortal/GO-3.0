package com.github.Qortal.qortalMobile;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Downloads a new build of the app and hands it to Android's installer.
 *
 * The file goes to the app's own cache rather than Documents: an update is not
 * something the user asked to keep, and the private directory is what the
 * FileProvider can grant the package installer read access to without any
 * storage permission. The download itself is {@link DocumentDownloads}': it
 * waits for a network and goes on where it stopped, with the screen off and
 * without the page too. What is there of a build stays for the next try
 * ({@link UpdateFile}); the files of other builds are removed.
 *
 * The node names the build, so nothing it delivers is trusted: the download
 * only runs over HTTPS (or plain HTTP to a node on this phone), and before the
 * installer is started the file must be GO's own package, signed by the
 * installed GO's key, with a higher versionCode ({@link AppUpdatePolicy}).
 * This is the only place GO starts a package install.
 */
@CapacitorPlugin(name = "QortalAppUpdate")
public class AppUpdatePlugin extends Plugin {

  private static final String TAG = "QortalAppUpdate";
  private static final String UPDATE_DIR = "updates";
  /** Frequent enough to look live, rare enough not to flood the bridge. */
  private static final long PROGRESS_INTERVAL_MS = 250;

  private final ExecutorService worker = Executors.newSingleThreadExecutor();

  /**
   * Fetches a build from the node. Rejects with a code
   * ({@link AppUpdatePolicy#failureCode}); a new page that asks for the build
   * that is on its way gets that download's answer.
   */
  @PluginMethod
  public void download(PluginCall call) {
    String url = call.getString("url");
    String build = call.getString("build");
    if (url == null || url.isEmpty()) {
      call.reject("url is required");
      return;
    }
    if (build == null || build.isEmpty()) {
      call.reject("build is required");
      return;
    }
    DocumentDownloads.Tray tray = FileWriter.trayOf(call.getObject("tray"));
    if (tray == null) {
      call.reject("tray is required");
      return;
    }
    AppUpdatePolicy.UrlVerdict urlVerdict = AppUpdatePolicy.checkDownloadUrl(url);
    if (urlVerdict != AppUpdatePolicy.UrlVerdict.OK) {
      call.reject(urlRefusalMessage(urlVerdict), urlVerdict.code);
      return;
    }
    DocumentDownloads.Order order = new DocumentDownloads.Order();
    order.url = url;
    // Sent as a header, not in the URL: native HTTP is not subject to the
    // node's CORS rules, and a URL ends up in error text and logs.
    order.apiKey = call.getString("apiKey");
    order.name = build;
    order.folder = "";
    order.mimeType = PackageArchivePolicy.APK_MIME;
    order.place = new UpdateFolder(getContext().getApplicationContext(), build);
    order.nodeHasFile = nodeHasFile(call);
    // Not call.getLong, which takes a number that fits an int for missing.
    order.atLeastBytes = call.getData().optLong("atLeastBytes", -1);
    order.tray = tray;
    DocumentDownloads.get(getContext()).start(order, new UpdatePage(call));
  }

  private static boolean nodeHasFile(PluginCall call) {
    return Boolean.TRUE.equals(call.getBoolean("nodeHasFile", false));
  }

  /** Where an update is saved, and which addresses it may come from. Outlives the page. */
  private static final class UpdateFolder implements DocumentDownloads.Place {
    private final Context appContext;
    private final String build;

    UpdateFolder(Context appContext, String build) {
      this.appContext = appContext;
      this.build = build;
    }

    @Override
    public DownloadTarget open() throws IOException {
      File directory = updateDirectory(appContext);
      UpdateFile.removeOthers(directory, build);
      // Refuse a build that is not GO's before anyone is asked to install it.
      return new UpdateFile(directory, build, apk -> verifyUpdateArchive(appContext, apk));
    }

    @Override
    public void check(String hopUrl) throws ResumableDownload.Refused {
      AppUpdatePolicy.UrlVerdict verdict = AppUpdatePolicy.checkDownloadUrl(hopUrl);
      if (verdict != AppUpdatePolicy.UrlVerdict.OK) {
        throw new ResumableDownload.Refused(verdict.code, urlRefusalMessage(verdict));
      }
    }
  }

  private final class UpdatePage implements DocumentDownloads.Page {
    private final PluginCall call;
    private long lastReport;

    UpdatePage(PluginCall call) {
      this.call = call;
    }

    @Override
    public void onProgress(long written, long total) {
      long now = SystemClock.elapsedRealtime();
      if (now - lastReport < PROGRESS_INTERVAL_MS) return;
      lastReport = now;
      notifyProgress(written, total, false);
    }

    @Override
    public void onWaiting(boolean waiting, long written, long total) {
      notifyProgress(written, total, waiting);
    }

    @Override
    public void onSaved(String target, long bytes) {
      JSObject result = new JSObject();
      result.put("path", target);
      result.put("bytes", bytes);
      call.resolve(result);
    }

    @Override
    public void onFailed(ResumableDownload.Failure failure) {
      String code = AppUpdatePolicy.failureCode(failure, nodeHasFile(call));
      String reason = SecretRedaction.redactText(failure.getMessage());
      Log.w(TAG, "update not downloaded: " + code + ": " + reason);
      call.reject("Failed to download the update: " + reason, code);
    }
  }

  /**
   * What is there of a build: its path once it is complete, and whether it is
   * on its way. The files of every other build are removed; with an empty
   * {@code build} all of them are.
   */
  @PluginMethod
  public void downloaded(PluginCall call) {
    String build = call.getString("build", "");
    worker.execute(() -> {
      File directory = updateDirectory(getContext());
      UpdateFile.removeOthers(directory, build);
      JSObject result = new JSObject();
      if (!build.isEmpty()) {
        File file = UpdateFile.finished(directory, build);
        if (file.isFile()) result.put("path", file.getAbsolutePath());
      }
      result.put(
        "running",
        DocumentDownloads.get(getContext()).isGoingOn(AppUpdatePolicy.TRAY_ID)
      );
      call.resolve(result);
    });
  }

  /** Whether Android will let this app ask to install a package at all. */
  @PluginMethod
  public void canInstall(PluginCall call) {
    JSObject result = new JSObject();
    boolean allowed = true;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      allowed = getContext().getPackageManager().canRequestPackageInstalls();
    }
    result.put("allowed", allowed);
    call.resolve(result);
  }

  /** Sends the user to the system screen where that permission is granted. */
  @PluginMethod
  public void requestInstallPermission(PluginCall call) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      call.resolve();
      return;
    }
    try {
      Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
      intent.setData(Uri.parse("package:" + getContext().getPackageName()));
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      getContext().startActivity(intent);
      call.resolve();
    } catch (Exception e) {
      call.reject("Could not open the install-permission screen: " + e.getMessage());
    }
  }

  @PluginMethod
  public void install(PluginCall call) {
    String path = call.getString("path");
    if (path == null || path.isEmpty()) {
      call.reject("path is required");
      return;
    }
    // Parsing and signature-checking a large APK takes a moment; keep it off
    // the plugin thread.
    worker.execute(() -> {
      File file = null;
      try {
        Context context = getContext();
        file = new File(path).getCanonicalFile();
        File directory = updateDirectory(context).getCanonicalFile();
        // Only a file this plugin downloaded: never a saved or received APK.
        if (!AppUpdatePolicy.isInsideDirectory(file.getPath(), directory.getPath())) {
          call.reject("Only a downloaded update can be installed", "UPDATE_BAD_PATH");
          return;
        }
        if (!file.isFile()) {
          // Android empties the cache when the phone runs full.
          call.reject("The downloaded update is no longer there", "UPDATE_GONE");
          return;
        }
        verifyUpdateArchive(context, file);

        Uri uri = FileProvider.getUriForFile(
          context,
          context.getPackageName() + ".fileprovider",
          file
        );
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, PackageArchivePolicy.APK_MIME);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        String installer = systemInstallerPackage(context, intent);
        if (installer != null) intent.setPackage(installer);
        context.startActivity(intent);
        call.resolve();
      } catch (ResumableDownload.Refused refused) {
        Log.w(TAG, "install refused: " + refused.code);
        // Kept, it would be offered again.
        //noinspection ResultOfMethodCallIgnored
        file.delete();
        call.reject(refused.getMessage(), refused.code);
      } catch (Exception e) {
        call.reject("Could not open the installer: " + SecretRedaction.redactText(e.getMessage()));
      }
    });
  }

  private static File updateDirectory(Context context) {
    return new File(context.getCacheDir(), UPDATE_DIR);
  }

  /** Throws unless {@code apk} is a newer GO, same signer. */
  private static void verifyUpdateArchive(Context context, File apk)
    throws ResumableDownload.Refused {
    AppUpdatePolicy.PackageFacts archive = readArchive(context, apk);
    AppUpdatePolicy.PackageFacts installed = readInstalled(context);
    AppUpdatePolicy.Verdict verdict = AppUpdatePolicy.checkArchive(archive, installed);
    if (verdict != AppUpdatePolicy.Verdict.OK) {
      throw new ResumableDownload.Refused(verdict.code, archiveRefusalMessage(verdict));
    }
  }

  @SuppressWarnings("deprecation")
  private static AppUpdatePolicy.PackageFacts readArchive(Context context, File apk) {
    try {
      PackageManager pm = context.getPackageManager();
      // Android 9 only reads an archive's certificates when GET_SIGNATURES is
      // set, even if GET_SIGNING_CERTIFICATES is asked for; pass both.
      int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
        ? PackageManager.GET_SIGNING_CERTIFICATES | PackageManager.GET_SIGNATURES
        : PackageManager.GET_SIGNATURES;
      PackageInfo info = pm.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
      return info == null ? null : facts(info);
    } catch (Exception e) {
      return null;
    }
  }

  @SuppressWarnings("deprecation")
  private static AppUpdatePolicy.PackageFacts readInstalled(Context context) {
    try {
      PackageManager pm = context.getPackageManager();
      int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
        ? PackageManager.GET_SIGNING_CERTIFICATES
        : PackageManager.GET_SIGNATURES;
      return facts(pm.getPackageInfo(context.getPackageName(), flags));
    } catch (Exception e) {
      return null;
    }
  }

  @SuppressWarnings("deprecation")
  private static AppUpdatePolicy.PackageFacts facts(PackageInfo info) {
    List<String> current;
    List<String> history;
    long versionCode;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      versionCode = info.getLongVersionCode();
      SigningInfo signing = info.signingInfo;
      if (signing == null) {
        current = digests(info.signatures);
        history = Collections.emptyList();
      } else if (signing.hasMultipleSigners()) {
        current = digests(signing.getApkContentsSigners());
        history = current;
      } else {
        current = digests(signing.getApkContentsSigners());
        history = digests(signing.getSigningCertificateHistory());
      }
    } else {
      versionCode = info.versionCode;
      current = digests(info.signatures);
      history = current;
    }
    return new AppUpdatePolicy.PackageFacts(info.packageName, versionCode, current, history);
  }

  private static List<String> digests(Signature[] signatures) {
    List<String> out = new ArrayList<>();
    if (signatures == null) return out;
    try {
      for (Signature signature : signatures) {
        if (signature == null) continue;
        MessageDigest sha256 = MessageDigest.getInstance("SHA-256");
        out.add(AppUpdatePolicy.hex(sha256.digest(signature.toByteArray())));
      }
    } catch (Exception e) {
      return new ArrayList<>();
    }
    return out;
  }

  /**
   * The phone's own package installer, so no other app that claims APKs can
   * stand in for it. Null (fall back to the plain intent) when Android does
   * not show it to GO or more than one system app claims the job.
   */
  private static String systemInstallerPackage(Context context, Intent intent) {
    try {
      List<ResolveInfo> matches = context
        .getPackageManager()
        .queryIntentActivities(intent, PackageManager.MATCH_SYSTEM_ONLY);
      Set<String> packages = new LinkedHashSet<>();
      for (ResolveInfo match : matches) {
        ActivityInfo activity = match.activityInfo;
        if (activity == null || activity.applicationInfo == null) continue;
        if ((activity.applicationInfo.flags & ApplicationInfo.FLAG_SYSTEM) == 0) continue;
        packages.add(activity.packageName);
      }
      return packages.size() == 1 ? packages.iterator().next() : null;
    } catch (Exception e) {
      return null;
    }
  }

  private static String urlRefusalMessage(AppUpdatePolicy.UrlVerdict verdict) {
    if (verdict == AppUpdatePolicy.UrlVerdict.INSECURE) {
      return "Updates are only downloaded over HTTPS or from a node on this phone";
    }
    return "The update address is not a web address";
  }

  private static String archiveRefusalMessage(AppUpdatePolicy.Verdict verdict) {
    switch (verdict) {
      case WRONG_PACKAGE:
        return "The downloaded file is not a Qortal GO build";
      case WRONG_SIGNER:
        return "The downloaded build is not signed with the installed app's key";
      case NOT_NEWER:
        return "The downloaded build is not newer than the installed app";
      default:
        return "The downloaded file is not a readable app package";
    }
  }

  private void notifyProgress(long written, long total, boolean waiting) {
    JSObject payload = new JSObject();
    payload.put("bytes", written);
    payload.put("total", total > 0 ? total : 0);
    payload.put(
      "percent",
      total > 0 ? Math.min(100, (int) ((written * 100) / total)) : -1
    );
    payload.put("waiting", waiting);
    notifyListeners("downloadProgress", payload);
  }
}
