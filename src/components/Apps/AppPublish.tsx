import {
  ChangeEvent,
  CompositionEvent,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { Ref } from 'react';
import {
  Alert,
  alpha,
  Box,
  Button,
  MenuItem,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useTheme,
} from '@mui/material';
import { useSetAtom } from 'jotai';
import { QORTAL_APP_CONTEXT, getBaseApiReact } from '../../App';
import { executeEvent } from '../../utils/events';
import { LoadingSnackbar } from '../Snackbar/LoadingSnackbar';
import { CustomizedSnackbars } from '../Snackbar/Snackbar';
import { getFee } from '../../background/background.ts';
import { publishTimeLimitMs } from '../../qdn/publish/publishProgress';
import {
  QDN_DESCRIPTION_MAX_BYTES,
  QDN_TITLE_MAX_BYTES,
  fitEdit,
  limitQdnDescription,
  limitQdnTag,
  limitQdnTitle,
  utf8ByteLength,
} from '../../utils/qdnMetadataLimits';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import { useTranslation } from 'react-i18next';
import { infoSnackGlobalAtom, openSnackGlobalAtom } from '../../atoms/global';
import { useSortedMyNames } from '../../hooks/useSortedMyNames';
import { ReturnIcon } from '../../assets/Icons/ReturnIcon.tsx';
import {
  EMPTY_PREFILL,
  PublishPrefill,
  loadPublishPrefill,
} from './appPublishPrefill';
import {
  PublishProfile,
  loadPublishProfile,
  prefillFromProfile,
  publishProfileKey,
  publishSignature,
  savePublishProfile,
} from './publishProfiles';
import type { PublishSource } from './publishSource';
import { PublishSourcePicker } from './PublishSourcePicker';
import {
  checkPageExtras,
  ExtrasSummary,
  extrasPartCount,
  PagePart,
  PartsLeft,
  PublishExtras,
  PublishExtrasHandle,
  PublishPageExtras,
  publishPageExtras,
  ShotsOutcome,
} from './AppPage/PublishPageExtras';
import { NameAvatar } from './AppPage/AppPageParts';
import { appPageErrorText } from './AppPage/appPageErrors';
import {
  FormSection,
  PublishPreviewCard,
  PublishSummaryCard,
} from './PublishFormParts';

const TITLE_MAX_CHARS = 80;
const DESCRIPTION_MAX_CHARS = 240;
const TAG_MAX_CHARS = 20;

/**
 * Text state that applies Core's metadata limit, so the form shows what Core
 * will keep: it cuts the title and description by UTF-8 bytes, not
 * characters (see utils/qdnMetadataLimits.ts). The setter limits any text, as
 * a prefill sets it. The input handlers are for the field: an edit that
 * doesn't fit loses only what was typed or pasted, never the text already
 * there, and nothing is cut while an input method (IME) is still composing.
 */
const useLimitedText = (limit: (value: string) => string) => {
  const [value, setValue] = useState('');
  // What the field held when an input method started composing; null while
  // none is.
  const composedFromRef = useRef<string | null>(null);
  const setLimited = useCallback(
    (next: string) => setValue(limit(next)),
    [limit]
  );
  const fit = (input: HTMLInputElement, previous: string) => {
    const { text, caret } = fitEdit(previous, input.value, limit);
    setValue(text);
    if (caret === null) return;
    // React writes the cut text back into the field, which puts the caret at
    // the end: it goes back after what was kept of the edit.
    queueMicrotask(() => {
      if (input.value === text && document.activeElement === input) {
        input.setSelectionRange(caret, caret);
      }
    });
  };
  const input = {
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (composedFromRef.current === null) {
        fit(event.target as HTMLInputElement, value);
      } else {
        setValue(event.target.value);
      }
    },
    onCompositionStart: () => {
      composedFromRef.current = value;
    },
    onCompositionEnd: (event: CompositionEvent<HTMLInputElement>) => {
      const previous = composedFromRef.current ?? value;
      composedFromRef.current = null;
      fit(event.currentTarget, previous);
    },
  };
  return [value, setLimited, input] as const;
};

/** A text field with its byte counter, or its error, under it. */
const LimitedField = ({
  error,
  input,
  maxLength,
  onEdit,
  used,
  ...field
}: {
  error: string;
  input: ReturnType<typeof useLimitedText>[2];
  label: string;
  maxLength: number;
  minRows?: number;
  multiline?: boolean;
  onEdit: () => void;
  ref: Ref<HTMLDivElement>;
  /** Used and allowed, such as "12/80". */
  used: string;
  value: string;
}) => (
  <TextField
    {...field}
    error={!!error}
    FormHelperTextProps={{
      sx: { display: 'flex', gap: 1, justifyContent: 'space-between' },
    }}
    fullWidth
    helperText={
      <>
        <span>{error}</span>
        <span>{used}</span>
      </>
    }
    inputProps={{
      maxLength,
      onCompositionEnd: input.onCompositionEnd,
      onCompositionStart: input.onCompositionStart,
    }}
    onChange={(event) => {
      onEdit();
      input.onChange(event);
    }}
  />
);

/** Two columns from this form width on. */
const WIDE_FORM = 980;

const MEGABYTE = 1024 * 1024;

const capital = { postProcess: 'capitalizeFirstChar' };

/**
 * The form's width. While it is hidden (display: none) it measures 0: it
 * keeps the width it last had, and is laid out as it was when it shows again.
 */
const useElementWidth = () => {
  const [width, setWidth] = useState(0);
  const [element, setElement] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!element) return;
    const measure = () => {
      const next = element.clientWidth;
      if (next > 0) setWidth(next);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return { width, ref: setElement };
};

/** How much input each part of the form has had. */
interface InputCounts {
  /** Everything but the page parts. */
  app: number;
  page: number;
  shots: number;
}

/**
 * Page parts that failed after their app went out. The form keeps them, to
 * publish them again without the app.
 */
interface LeftParts {
  app: { service: string; name: string };
  /** The app's signature, which the page's version describes. */
  signature: string;
  page: boolean;
  shots: boolean;
  /** What failed and why, in words. */
  message: string;
}

/** What the form is for now, for a button that leads back to it. */
export interface PublishFormStatus {
  name: string;
  service: 'APP' | 'WEBSITE';
  /** Holds input that isn't published yet. */
  unsaved: boolean;
  publishing: boolean;
}

interface AppPublishProps {
  categories: any;
  myAddress: any;
  myName: any;
  initialName?: string;
  initialAppType?: 'APP' | 'WEBSITE';
  isAppTypeLocked?: boolean;
  /** Opened from Update on a published app: the name can't be changed. */
  isUpdate?: boolean;
  /**
   * False while the form is kept behind another screen: an app published
   * from there doesn't open over what the user is looking at.
   */
  isShown?: boolean;
  /** The Return button. */
  onLeave?: () => void;
  /** Everything is published: the form can go. */
  onDone?: () => void;
  onStatusChange?: (status: PublishFormStatus) => void;
  /** Opens the chosen zip on this phone, where that can be done. */
  onTryOut?: (file: File) => void;
}

const leaveWithReturn = () => executeEvent('navigateBack', {});

export const AppPublish = ({
  categories,
  myAddress,
  myName,
  initialName = '',
  initialAppType = 'APP',
  isAppTypeLocked = false,
  isUpdate = false,
  isShown = true,
  onLeave = leaveWithReturn,
  onDone,
  onStatusChange,
  onTryOut,
}: AppPublishProps) => {
  const [names, setNames] = useState<string[]>([]);
  // Whether the node has said which names the account has.
  const [namesLoaded, setNamesLoaded] = useState(false);
  const [name, setName] = useState(initialName);
  const [title, setTitle, titleInput] = useLimitedText(limitQdnTitle);
  const [description, setDescription, descriptionInput] =
    useLimitedText(limitQdnDescription);
  const [category, setCategory] = useState('');
  const [appType, setAppType] = useState(initialAppType);
  const [source, setSource] = useState<PublishSource | null>(null);
  // What this phone remembers of the last publish of this name and type.
  const [profile, setProfile] = useState<PublishProfile | null>(null);
  // When the version the node lists was published (0: it lists none).
  const [listedAt, setListedAt] = useState(0);
  const { show } = useContext(QORTAL_APP_CONTEXT);
  const theme = useTheme();
  const { t, i18n } = useTranslation(['auth', 'core', 'group', 'question']);
  const [tag1, setTag1, tag1Input] = useLimitedText(limitQdnTag);
  const [tag2, setTag2, tag2Input] = useLimitedText(limitQdnTag);
  const [tag3, setTag3, tag3Input] = useLimitedText(limitQdnTag);
  const [tag4, setTag4, tag4Input] = useLimitedText(limitQdnTag);
  const [tag5, setTag5, tag5Input] = useLimitedText(limitQdnTag);
  const [openSnack, setOpenSnack] = useState(false);
  const [infoSnack, setInfoSnack] = useState(null);
  // The form closes as the published app opens: what the publish did is told
  // by GO's own snackbar, which stays.
  const setInfoSnackGlobal = useSetAtom(infoSnackGlobalAtom);
  const setOpenSnackGlobal = useSetAtom(openSnackGlobalAtom);
  const [isLoading, setIsLoading] = useState('');
  const [prefillPending, setPrefillPending] = useState(false);
  const [activeField, setActiveField] = useState<string | null>(null);
  // Publish was pressed with something missing: those fields are marked.
  const [showMissing, setShowMissing] = useState(false);
  // The latest prefill; an answer for an earlier name or type is dropped.
  const prefillRunRef = useRef(0);
  // Fields the user changed since that prefill started: it never overwrites them.
  const editedFieldsRef = useRef(new Set<string>());
  // Fields that hold what a prefill filled in, not what the user typed.
  const prefilledFieldsRef = useRef(new Set<string>());
  // Anything the user chose or typed since the form opened or last published.
  // What a prefill fills in is not counted.
  const [hasUnsavedInput, setHasUnsavedInput] = useState(false);
  // Counts the input, so a publish that ends later sees what came after it.
  const inputCountRef = useRef(0);
  const noteInput = () => {
    inputCountRef.current += 1;
    setHasUnsavedInput(true);
  };
  const markEdited = (field: string) => {
    editedFieldsRef.current.add(field);
    prefilledFieldsRef.current.delete(field);
    noteInput();
  };
  // The page parts' share of it, so a retry of some parts knows what it
  // publishes.
  const partInputRef = useRef<Record<PagePart, number>>({ page: 0, shots: 0 });
  const notePartInput = (part: PagePart) => {
    partInputRef.current[part] += 1;
    noteInput();
  };
  const inputCounts = (): InputCounts => {
    const { page, shots } = partInputRef.current;
    return { app: inputCountRef.current - page - shots, page, shots };
  };
  // Each part's input when it last went out.
  const publishedInputRef = useRef<InputCounts>({ app: 0, page: 0, shots: 0 });
  /**
   * Whether the form holds typed input that hasn't gone out. A page part
   * counts only while it still holds something: another type or name
   * empties it.
   */
  const hasUnpublishedInput = () => {
    const now = inputCounts();
    const published = publishedInputRef.current;
    const drafts = pageExtrasRef.current?.hasDrafts() ?? {
      page: false,
      shots: false,
    };
    return (
      now.app > published.app ||
      (now.page > published.page && drafts.page) ||
      (now.shots > published.shots && drafts.shots)
    );
  };
  // Page parts that failed after the app went out, kept to publish again.
  const [leftParts, setLeftParts] = useState<LeftParts | null>(null);
  // An app being published keeps its name and type until its page parts are
  // out: the page section would otherwise show another app's page.
  const [publishing, setPublishing] = useState(false);
  const publishingRef = useRef(false);
  const isShownRef = useRef(isShown);
  isShownRef.current = isShown;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;
  useEffect(() => {
    onStatusChangeRef.current?.({
      name,
      service: appType,
      unsaved: hasUnsavedInput,
      publishing,
    });
  }, [appType, hasUnsavedInput, name, publishing]);
  // Whether the form is still open (a sign-out closes it).
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  // Screenshots, version and What's new, published right after the app.
  const pageExtrasRef = useRef<PublishExtrasHandle>(null);
  // What became of the screenshots, for the form if it's still open.
  const noteShots = (outcome: ShotsOutcome) =>
    pageExtrasRef.current?.noteShots(outcome);
  /** Before the fee: screenshots the node can't confirm stop it, in words. */
  const checkExtras = async (
    app: { service: string; name: string },
    extras: PublishExtras | null
  ) => {
    if (!extras?.shots) return;
    await checkPageExtras(app, extras, noteShots).catch((cause) => {
      throw new Error(appPageErrorText(t, cause));
    });
    // Closed meanwhile: as if the fee were declined, for a form that's gone.
    if (!isMountedRef.current) {
      throw Object.assign(new Error(''), { isCanceled: true });
    }
  };
  const [extrasSummary, setExtrasSummary] = useState<ExtrasSummary | null>(
    null
  );
  const [unitFee, setUnitFee] = useState<number | null>(null);
  const { width, ref: formRef } = useElementWidth();
  const wide = width >= WIDE_FORM;
  const maxFileSize = appType === 'APP' ? 50 * MEGABYTE : 400 * MEGABYTE;
  // A website's zip may be too large once Q-App is chosen instead.
  const isTooLarge = !!source && source.file.size > maxFileSize;
  const showError = (message: string) => {
    setInfoSnack({ type: 'error', message });
    setOpenSnack(true);
  };

  /**
   * Fills in the form, except fields the user changed meanwhile. The limited
   * setters cut the text as Core will. With `filledOnly`, only fields an
   * earlier prefill filled in: what the user typed stays.
   */
  const applyPrefill = (prefill: PublishPrefill, filledOnly = false) => {
    const edited = editedFieldsRef.current;
    const prefilled = prefilledFieldsRef.current;
    const setters: [string, (value: string) => void, string][] = [
      ['title', setTitle, prefill.title],
      ['description', setDescription, prefill.description],
      ['category', setCategory, prefill.category],
      ...[setTag1, setTag2, setTag3, setTag4, setTag5].map(
        (setTag, index) =>
          [`tag${index + 1}`, setTag, prefill.tags[index] || ''] as [
            string,
            (value: string) => void,
            string,
          ]
      ),
    ];
    setters.forEach(([field, setValue, value]) => {
      if (edited.has(field) || (filledOnly && !prefilled.has(field))) return;
      setValue(value);
      prefilled.add(field);
    });
  };

  // The account has one name: nobody chose it, so another type alone means
  // the first one was wrong, not the input.
  const isOnlyName = names.length === 1 && names[0] === name;

  // Another app or website: the zip chosen for one is never published as
  // another. One chosen before a name was picked is kept: there was no app
  // yet that it was for.
  const targetRef = useRef({ name, appType });
  useEffect(() => {
    const previous = targetRef.current;
    if (previous.name === name && previous.appType === appType) return;
    targetRef.current = { name, appType };
    if (previous.name && !(isOnlyName && previous.name === name)) {
      setSource(null);
    }
  }, [appType, name]);

  useEffect(() => {
    if (!name || !appType) return;
    const run = ++prefillRunRef.current;
    editedFieldsRef.current = new Set();
    const controller = new AbortController();
    setProfile(null);
    setListedAt(0);
    setPrefillPending(true);

    Promise.all([
      loadPublishPrefill(getBaseApiReact(), appType, name, {
        signal: controller.signal,
      }),
      loadPublishProfile(publishProfileKey(myAddress, appType, name)),
    ])
      .then(([result, savedProfile]) => {
        if (run !== prefillRunRef.current) return;
        setProfile(savedProfile);
        setListedAt(result.kind === 'none' ? 0 : (result.updated ?? 0));
        // What this phone sent last time, when the node has nothing to give.
        const fromProfile = prefillFromProfile(savedProfile);
        // No app for this name yet, or details the node can't give: what was
        // filled in for the name before goes, what the user typed stays.
        if (result.kind === 'found') applyPrefill(result.prefill);
        else if (fromProfile) applyPrefill(fromProfile);
        else applyPrefill(EMPTY_PREFILL, true);
        if (result.kind === 'unavailable') {
          setInfoSnack({
            type: 'warning',
            message: t(
              fromProfile
                ? 'core:publish_update.filled_from_profile'
                : 'core:message.generic.app_details_unavailable',
              capital
            ),
          });
          setOpenSnack(true);
        }
      })
      .catch(() => {
        // Aborted: a newer name or type, or the form closed.
      })
      .finally(() => {
        if (run === prefillRunRef.current) setPrefillPending(false);
      });

    return () => controller.abort();
  }, [name, appType, myAddress]);

  const getNames = useCallback(async () => {
    if (!myAddress) return;
    try {
      setIsLoading(t('core:loading.generic', capital));
      const res = await fetch(
        `${getBaseApiReact()}/names/address/${myAddress}?limit=0`
      );
      const data = await res.json();
      if (!Array.isArray(data)) return;
      setNames(data.map((item) => item.name));
      // The only name there is needs no choosing. Not once details are typed:
      // those of an app it already has would replace them.
      if (data.length === 1 && !editedFieldsRef.current.size) {
        setName((current) => current || data[0].name);
      }
      setNamesLoaded(true);
    } catch (error) {
      console.error(error);
    } finally {
      setIsLoading('');
    }
  }, [myAddress]);
  useEffect(() => {
    getNames();
  }, [getNames]);

  useEffect(() => {
    if (initialName) setName(initialName);
  }, [initialName]);

  useEffect(() => {
    let alive = true;
    // Only to show it: Publish reads the fee again.
    Promise.resolve(getFee('ARBITRARY'))
      .then((fee) => {
        const value = Number(fee?.fee);
        if (alive && Number.isFinite(value)) setUnitFee(value);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const mySortedNames = useSortedMyNames(names, myName);
  // The name an update is for shows even before the node lists the names.
  const nameOptions =
    name && !mySortedNames.includes(name)
      ? [name, ...mySortedNames]
      : mySortedNames;
  const hasNoName = namesLoaded && names.length === 0;
  const tagLabel = (number: number) =>
    t('core:tag_number', { number, ...capital });
  const tags = useMemo(
    () => [tag1, tag2, tag3, tag4, tag5],
    [tag1, tag2, tag3, tag4, tag5]
  );
  const tagInputs = [tag1Input, tag2Input, tag3Input, tag4Input, tag5Input];
  const activeTag = tags.findIndex((_tag, index) => {
    return activeField === `tag${index + 1}`;
  });

  // What the form still needs, in the words of the summary's checklist.
  const checklist = [
    {
      key: 'name',
      label: t('core:publish_form.check_name', capital),
      done: !!name,
    },
    {
      key: 'files',
      label: t('core:publish_form.check_files', capital),
      done: !!source && !isTooLarge,
    },
    {
      key: 'title',
      label: t('core:publish_form.check_title', capital),
      // Spaces alone are no title or description.
      done: !!title.trim(),
    },
    {
      key: 'description',
      label: t('core:publish_form.check_description', capital),
      done: !!description.trim(),
    },
    {
      key: 'category',
      label: t('core:publish_form.check_category', capital),
      done: !!category,
    },
  ];
  const isMissing = (key: string) =>
    showMissing && checklist.some((item) => item.key === key && !item.done);
  const partRefs = useRef<Record<string, HTMLElement | null>>({});
  const partRef = (key: string) => (element: HTMLElement | null) => {
    partRefs.current[key] = element;
  };

  /** What failed after the app went out, and why, in words. */
  const partsLeftText = (left: PartsLeft) =>
    t(
      left.extras.page
        ? left.extras.shots
          ? 'core:app_page.publish.left_both'
          : 'core:app_page.publish.left_page'
        : 'core:app_page.publish.left_shots',
      {
        // Never empty, and never an internal code such as SHOT_UNAVAILABLE.
        error: appPageErrorText(t, left.error, { inSentence: true }),
        ...capital,
      }
    );

  /** Tells GO's own snackbar what went out, which stays if the form goes. */
  const tellPublished = (leftText: string) => {
    setInfoSnackGlobal(
      leftText
        ? { type: 'warning', message: leftText }
        : {
            type: 'success',
            message: t('core:message.success.published', capital),
          }
    );
    setOpenSnackGlobal(true);
  };

  /** All of it is out: the form goes, and the app opens in its place. */
  const finish = (app: { service: string; name: string }) => {
    setHasUnsavedInput(false);
    onDoneRef.current?.();
    // The user went to another screen meanwhile: the snackbar tells there.
    if (!isShownRef.current) return;
    const dataObj = {
      name: app.name,
      service: app.service,
      metadata: {
        title: title,
        description: description,
        category: category,
      },
      created: Date.now(),
    };
    executeEvent('addTab', {
      data: dataObj,
    });
  };

  const publishApp = async () => {
    // Publishing before the form is filled in would replace the app's details.
    if (prefillPending || extrasSummary?.isWaiting || publishingRef.current)
      return;
    if (isTooLarge) {
      partRefs.current.files?.scrollIntoView?.({
        behavior: 'smooth',
        block: 'center',
      });
      showError(
        t('core:message.error.file_too_large', {
          filename: source.name,
          size: maxFileSize / MEGABYTE,
          ...capital,
        })
      );
      return;
    }
    const missing = checklist.filter((item) => !item.done);
    if (missing.length > 0) {
      setShowMissing(true);
      partRefs.current[missing[0].key]?.scrollIntoView?.({
        behavior: 'smooth',
        block: 'center',
      });
      showError(
        t('core:message.error.missing_fields', {
          fields: missing.map((item) => item.label).join(', '),
          ...capital,
        })
      );
      return;
    }
    publishingRef.current = true;
    // What the form holds now is what this publish takes.
    const taken = inputCounts();
    setPublishing(true);
    try {
      const file = source.file;
      const extras = pageExtrasRef.current?.prepare() ?? null;
      const extraParts = extrasPartCount(extras);
      // Screenshots the node can't confirm stop the publish before the fee.
      await checkExtras({ service: appType, name }, extras);
      const fee = await getFee('ARBITRARY');

      await show({
        message: extraParts
          ? t('core:app_page.publish.confirm_with_page', {
              count: extraParts,
              ...capital,
            })
          : t('core:message.question.publish_app', {
              postProcess: 'capitalizeFirstChar',
            }),
        publishFee: extraParts
          ? `${(Number(fee.fee) * (1 + extraParts)).toFixed(2)} QORT`
          : fee.fee + ' QORT',
      });
      setIsLoading(
        t('core:message.generic.publishing', {
          postProcess: 'capitalizeFirstChar',
        })
      );
      const response = await new Promise((res, rej) => {
        window
          .sendMessage(
            'publishOnQDN',
            {
              data: file,
              service: appType,
              title,
              name,
              description,
              category,
              tag1,
              tag2,
              tag3,
              tag4,
              tag5,
              uploadType: 'zip',
            },
            publishTimeLimitMs(file.size)
          )
          .then((response) => {
            if (!response?.error) {
              res(response);
              return;
            }
            rej(response.error);
          })
          .catch((error) => {
            rej(
              error.message ||
                t('core:message.error.generic', {
                  postProcess: 'capitalizeFirstChar',
                })
            );
          });
      });
      const signature = publishSignature(response);
      // The page parts go after the app; the ones that fail are given back.
      const left = await publishPageExtras(
        { service: appType, name },
        extras,
        signature || '',
        noteShots
      );
      const leftText = left ? partsLeftText(left) : '';
      // What this publish took is published now: the form's fields, and the
      // page parts that went out.
      const before = publishedInputRef.current;
      publishedInputRef.current = {
        app: taken.app,
        page: left?.extras.page ? before.page : taken.page,
        shots: left?.extras.shots ? before.shots : taken.shots,
      };
      tellPublished(leftText);
      const published: PublishProfile = {
        publishedAt: Date.now(),
        metadata: {
          title,
          description,
          category,
          tags: tags.filter(Boolean),
        },
        ...(signature ? { signature } : {}),
      };
      setProfile((current) => ({ ...current, ...published }));
      void savePublishProfile(
        publishProfileKey(myAddress, appType, name),
        published
      );
      // The form closed while its page parts went out: no tab opens.
      if (!isMountedRef.current) return;
      // Some of the page didn't go out: the form keeps it, still unsaved, to
      // publish it again without the app.
      if (left) {
        setLeftParts({
          app: { service: appType, name },
          signature: signature || '',
          page: !!left.extras.page,
          shots: !!left.extras.shots,
          message: leftText,
        });
        return;
      }
      setLeftParts(null);
      // Input given while it was publishing isn't published: the form stays
      // with it, unsaved.
      if (hasUnpublishedInput()) return;
      finish({ service: appType, name });
    } catch (error) {
      // Declined: nothing failed, and the form is as it was.
      if (error?.isCanceled) return;
      setInfoSnack({
        type: 'error',
        // The publish gives its reason as plain text.
        message:
          (typeof error === 'string' ? error : error?.message) ||
          t('core:message.error.publish_app', {
            postProcess: 'capitalizeFirstChar',
          }),
      });
      setOpenSnack(true);
    } finally {
      publishingRef.current = false;
      setPublishing(false);
      setIsLoading('');
    }
  };

  /**
   * Publishes the page parts that failed after the app, as the form holds
   * them now, without the app. The app opens once nothing is left unpublished.
   */
  const retryLeftParts = async () => {
    const pending = leftParts;
    if (!pending || publishingRef.current) return;
    publishingRef.current = true;
    const taken = inputCounts();
    setPublishing(true);
    try {
      const prepared = pageExtrasRef.current?.prepare() ?? null;
      const extras: PublishExtras = {
        page: pending.page ? (prepared?.page ?? null) : null,
        shots: pending.shots ? (prepared?.shots ?? null) : null,
        pageWasRead: prepared?.pageWasRead,
      };
      // A part emptied since has nothing to publish: it is done.
      const parts = extrasPartCount(extras);
      if (parts) {
        await checkExtras(pending.app, extras);
        const fee = await getFee('ARBITRARY');
        await show({
          message: t('core:app_page.publish.confirm_retry', capital),
          publishFee: `${(Number(fee.fee) * parts).toFixed(2)} QORT`,
        });
        setIsLoading(t('core:message.generic.publishing', capital));
      }
      const left = parts
        ? await publishPageExtras(
            pending.app,
            extras,
            pending.signature,
            noteShots
          )
        : null;
      const leftText = left ? partsLeftText(left) : '';
      if (parts) tellPublished(leftText);
      // The parts that went out now are published as the form held them.
      const before = publishedInputRef.current;
      publishedInputRef.current = {
        ...before,
        ...(pending.page && !left?.extras.page ? { page: taken.page } : {}),
        ...(pending.shots && !left?.extras.shots ? { shots: taken.shots } : {}),
      };
      if (!isMountedRef.current) return;
      if (left) {
        setLeftParts({
          ...pending,
          page: !!left.extras.page,
          shots: !!left.extras.shots,
          message: leftText,
        });
        return;
      }
      setLeftParts(null);
      // Input given since, that none of this published, stays unsaved here.
      if (hasUnpublishedInput()) return;
      finish(pending.app);
    } catch (error) {
      // Declined: the parts stay to try again, and nothing failed.
      if (error?.isCanceled) return;
      showError(error?.message || t('core:message.error.publish_app', capital));
    } finally {
      publishingRef.current = false;
      setPublishing(false);
      setIsLoading('');
    }
  };

  const categoryName =
    categories?.find((item) => item?.id === category)?.name || '';
  const parts = [
    {
      key: 'app',
      label:
        appType === 'WEBSITE'
          ? t('core:publish_form.part_website', capital)
          : t('core:publish_form.part_app', capital),
    },
    ...(extrasSummary?.pageText
      ? [{ key: 'page', label: t('core:app_page.edit.part_page', capital) }]
      : []),
    ...(extrasSummary &&
    ['chosen', 'remove'].includes(extrasSummary.screenshots)
      ? [
          {
            key: 'shots',
            label: t('core:app_page.edit.part_screenshots', capital),
          },
        ]
      : []),
  ];
  const heading =
    isUpdate && name
      ? t('core:publish_update.title', { name, ...capital })
      : appType === 'WEBSITE'
        ? t('core:developer.publish_site', capital)
        : t('core:developer.publish_app', capital);
  // A publish from here is the last one even while the node doesn't list it.
  const lastPublished = Math.max(listedAt, profile?.publishedAt ?? 0);
  // Page parts still to publish belong to the app published here.
  const targetLocked = isUpdate || !!leftParts || publishing;
  // Read out by screen readers as the field's own error.
  const required = t('core:publish_form.required', capital);

  const sections = (
    <Box sx={{ minWidth: 0 }}>
      <FormSection
        hint={t('core:message.generic.one_app_per_name', capital)}
        number={1}
        title={t('core:publish_form.section_name', capital)}
      >
        <Box
          sx={{
            alignItems: 'flex-start',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 2,
          }}
        >
          <TextField
            disabled={targetLocked}
            error={isMissing('name')}
            helperText={
              hasNoName
                ? t('core:message.generic.name_publish', capital)
                : isMissing('name')
                  ? required
                  : listedAt && !isUpdate
                    ? t(
                        appType === 'WEBSITE'
                          ? 'core:publish_form.replaces_website'
                          : 'core:publish_form.replaces_app',
                        capital
                      )
                    : undefined
            }
            label={t('core:name_app', capital)}
            onChange={(event) => {
              noteInput();
              setName(event.target.value);
            }}
            ref={partRef('name')}
            select
            SelectProps={{ displayEmpty: true }}
            InputLabelProps={{ shrink: true }}
            sx={{
              flex: '1 1 220px',
              minWidth: 0,
              '& .MuiSelect-select': { overflow: 'hidden' },
            }}
            value={name}
          >
            <MenuItem value="">
              <em style={{ color: theme.palette.text.secondary }}>
                {t('core:action.select_name_app', capital)}
              </em>
            </MenuItem>
            {nameOptions.map((item) => (
              <MenuItem key={item} value={item}>
                <Box
                  component="span"
                  sx={{
                    alignItems: 'center',
                    display: 'flex',
                    gap: 1,
                    minWidth: 0,
                  }}
                >
                  <NameAvatar decorative name={item} size={24} />
                  <Box
                    component="span"
                    sx={{ overflow: 'hidden', textOverflow: 'ellipsis' }}
                  >
                    {item}
                  </Box>
                </Box>
              </MenuItem>
            ))}
          </TextField>
          <ToggleButtonGroup
            aria-label={t('core:app_service_type', capital)}
            exclusive
            onChange={(_event, value) => {
              if (!value) return;
              noteInput();
              setAppType(value);
            }}
            sx={{
              gap: 1,
              width: { xs: '100%', sm: 'auto' },
              // Two buttons of their own, not one split in two.
              '& .MuiToggleButton-root.MuiToggleButton-root': {
                border: `1px solid ${theme.palette.divider}`,
                borderRadius: '12px',
                flex: { xs: 1, sm: 'none' },
                fontWeight: 600,
                m: 0,
                minHeight: 48,
                px: 2.5,
                textTransform: 'none',
                '&.Mui-selected, &.Mui-selected:hover': {
                  backgroundColor: alpha(theme.palette.primary.main, 0.16),
                  borderColor: theme.palette.primary.main,
                  color: theme.palette.text.primary,
                },
                '&.Mui-selected.Mui-disabled': {
                  color: theme.palette.text.secondary,
                },
              },
            }}
            value={appType}
          >
            <ToggleButton
              disabled={
                targetLocked || (isAppTypeLocked && initialAppType !== 'APP')
              }
              value="APP"
            >
              {t('core:app_page.hero.type_app')}
            </ToggleButton>
            <ToggleButton
              disabled={
                targetLocked ||
                (isAppTypeLocked && initialAppType !== 'WEBSITE')
              }
              value="WEBSITE"
            >
              {t('core:website', capital)}
            </ToggleButton>
          </ToggleButtonGroup>
        </Box>
      </FormSection>

      <FormSection
        hint={t('core:publish_source.info_file', {
          size: maxFileSize / MEGABYTE,
          ...capital,
        })}
        number={2}
        title={t('core:publish_form.section_files', capital)}
      >
        <Box ref={partRef('files')}>
          <PublishSourcePicker
            disabled={publishing}
            maxSize={maxFileSize}
            missing={isMissing('files')}
            onChange={(next) => {
              noteInput();
              setSource(next);
            }}
            onError={showError}
            // A website may need the node it is served from; GO builds only
            // Q-Apps on the phone.
            onTryOut={appType === 'APP' ? onTryOut : undefined}
            source={source}
          />
        </Box>
      </FormSection>

      <FormSection
        hint={t('core:publish_form.listing_hint', capital)}
        number={3}
        title={t('core:publish_form.section_listing', capital)}
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <LimitedField
            error={isMissing('title') ? required : ''}
            input={titleInput}
            label={t('core:title', capital)}
            maxLength={TITLE_MAX_CHARS}
            onEdit={() => markEdited('title')}
            ref={partRef('title')}
            used={`${utf8ByteLength(title)}/${QDN_TITLE_MAX_BYTES}`}
            value={title}
          />
          <LimitedField
            error={isMissing('description') ? required : ''}
            input={descriptionInput}
            label={t('core:description', capital)}
            maxLength={DESCRIPTION_MAX_CHARS}
            minRows={3}
            multiline
            onEdit={() => markEdited('description')}
            ref={partRef('description')}
            used={`${utf8ByteLength(description)}/${QDN_DESCRIPTION_MAX_BYTES}`}
            value={description}
          />
          <TextField
            error={isMissing('category')}
            helperText={isMissing('category') ? required : undefined}
            label={t('core:category', capital)}
            onChange={(event) => {
              markEdited('category');
              setCategory(event.target.value);
            }}
            ref={partRef('category')}
            select
            SelectProps={{ displayEmpty: true }}
            InputLabelProps={{ shrink: true }}
            sx={{ maxWidth: { sm: 420 } }}
            value={category}
          >
            <MenuItem value="">
              <em style={{ color: theme.palette.text.secondary }}>
                {t('core:action.select_category', capital)}
              </em>
            </MenuItem>
            {categories?.map((item) => (
              <MenuItem key={item?.id} value={item?.id}>
                {item?.name}
              </MenuItem>
            ))}
          </TextField>
          <Box>
            <Box
              sx={{
                alignItems: 'baseline',
                display: 'flex',
                gap: 1,
                justifyContent: 'space-between',
                mb: 1,
              }}
            >
              <Typography sx={{ fontSize: '14px', fontWeight: 600 }}>
                {t('core:tags', capital)}
              </Typography>
              <Typography
                sx={{
                  color: 'text.secondary',
                  fontSize: '12px',
                  textAlign: 'end',
                }}
              >
                {activeTag >= 0
                  ? `${tagLabel(activeTag + 1)}: ${tags[activeTag].length}/${TAG_MAX_CHARS}`
                  : t('core:publish_form.tags_hint', capital)}
              </Typography>
            </Box>
            <Box
              sx={{
                display: 'grid',
                gap: 1,
                gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))',
              }}
            >
              {tags.map((tag, index) => (
                <TextField
                  inputProps={{
                    'aria-label': tagLabel(index + 1),
                    maxLength: TAG_MAX_CHARS,
                    onCompositionEnd: tagInputs[index].onCompositionEnd,
                    onCompositionStart: tagInputs[index].onCompositionStart,
                  }}
                  key={index}
                  onBlur={() => setActiveField(null)}
                  onChange={(event) => {
                    markEdited(`tag${index + 1}`);
                    tagInputs[index].onChange(event);
                  }}
                  onFocus={() => setActiveField(`tag${index + 1}`)}
                  placeholder={tagLabel(index + 1)}
                  size="small"
                  value={tag}
                />
              ))}
            </Box>
          </Box>
        </Box>
      </FormSection>

      <FormSection
        hint={t('core:app_page.publish.hint', capital)}
        number={4}
        title={t('core:app_page.publish.title', capital)}
      >
        <PublishPageExtras
          isOnlyName={isOnlyName}
          name={name}
          onInput={notePartInput}
          onSummaryChange={setExtrasSummary}
          ref={pageExtrasRef}
          service={appType}
        />
      </FormSection>
    </Box>
  );

  return (
    <Box ref={formRef} sx={{ width: '100%' }}>
      <Box
        sx={{
          maxWidth: '1160px',
          mx: 'auto',
          pb: 3,
          pt: { xs: 1, sm: 2 },
          px: { xs: 1.5, sm: 3 },
        }}
      >
        <Button
          onClick={onLeave}
          startIcon={<ReturnIcon />}
          sx={{
            color: 'text.primary',
            fontSize: '18px',
            fontWeight: 500,
            minHeight: 44,
            ml: 0.5,
            pl: 0,
            pr: 1.5,
            textTransform: 'none',
            '& .MuiButton-startIcon': { ml: 0 },
          }}
        >
          {t('core:action.return', capital)}
        </Button>
        <Box sx={{ mb: 2.5, mt: 1, px: 0.5 }}>
          <Typography
            component="h1"
            sx={{
              fontSize: { xs: '24px', sm: '28px' },
              fontWeight: 750,
              letterSpacing: '-0.02em',
              lineHeight: 1.25,
              overflowWrap: 'anywhere',
            }}
          >
            {heading}
          </Typography>
          <Typography
            sx={{ color: 'text.secondary', fontSize: '14px', mt: 0.5 }}
          >
            {lastPublished
              ? t('core:publish_update.last_published', {
                  date: new Date(lastPublished).toLocaleString(i18n?.language, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }),
                  ...capital,
                })
              : t('core:publish_form.intro', capital)}
          </Typography>
        </Box>

        {/* One tree for both layouts: the side column is a plain box when
            narrow, so nothing in the form is rebuilt when it gets wider or
            narrower. */}
        <Box
          sx={
            wide
              ? {
                  alignItems: 'start',
                  display: 'grid',
                  gap: 2.5,
                  gridTemplateColumns: 'minmax(0, 1fr) 340px',
                }
              : undefined
          }
        >
          {sections}
          <Box sx={wide ? { position: 'sticky', top: 16 } : undefined}>
            <PublishPreviewCard
              categoryName={categoryName}
              description={description}
              isWebsite={appType === 'WEBSITE'}
              name={name}
              shotUrls={extrasSummary?.shotUrls || []}
              // Each tag once, as the library shows them.
              tags={Array.from(
                new Set(tags.map((tag) => tag.trim()).filter(Boolean))
              )}
              title={title}
              version={extrasSummary?.version || ''}
            />
            {leftParts && (
              <Alert
                severity="warning"
                sx={{
                  borderRadius: '16px',
                  fontSize: 14,
                  mb: 2,
                  overflowWrap: 'anywhere',
                }}
              >
                {leftParts.message}
                <Box component="span" sx={{ display: 'block', mt: 0.5 }}>
                  {t('core:app_page.publish.left_hint', capital)}
                </Box>
                <Button
                  color="inherit"
                  disabled={!!isLoading || publishing}
                  onClick={retryLeftParts}
                  startIcon={<ReplayRoundedIcon />}
                  sx={{
                    borderRadius: '12px',
                    fontWeight: 600,
                    minHeight: 44,
                    mt: 1,
                    px: 2,
                    textTransform: 'none',
                  }}
                  variant="outlined"
                >
                  {t('core:retry', capital)}
                </Button>
              </Alert>
            )}
            <PublishSummaryCard
              busy={!!isLoading || publishing}
              checklist={checklist}
              disabled={prefillPending || !!extrasSummary?.isWaiting}
              onPublish={publishApp}
              parts={parts}
              publishLabel={t('core:action.publish', capital)}
              unitFee={unitFee}
            />
          </Box>
        </Box>
      </Box>

      <LoadingSnackbar
        open={!!isLoading || prefillPending}
        info={{
          message:
            isLoading ||
            t('core:loading.generic', { postProcess: 'capitalizeFirstChar' }),
        }}
      />
      <CustomizedSnackbars
        duration={3500}
        open={openSnack}
        setOpen={setOpenSnack}
        info={infoSnack}
        setInfo={setInfoSnack}
      />
    </Box>
  );
};
