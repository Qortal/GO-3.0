/** The picture is at least this wide, so another phone can scan it. */
const MIN_SIZE_PX = 1024;
/** White around the code, in modules (its squares): scanners need four. */
const QUIET_ZONE_MODULES = 4;

/** A code drawn by react-qr-code as a PNG picture. */
export async function qrCodeToPng(svg: SVGSVGElement): Promise<Blob> {
  const modules = Number(svg.getAttribute('viewBox')?.split(' ')[2]);
  if (!modules) throw new Error('Not a QR code');
  const side = modules + 2 * QUIET_ZONE_MODULES;
  // Whole pixels per module, so no edge is blurred.
  const scale = Math.ceil(MIN_SIZE_PX / side);

  const canvas = document.createElement('canvas');
  canvas.width = side * scale;
  canvas.height = side * scale;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas to draw the QR code on');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(scale, scale);
  context.translate(QUIET_ZONE_MODULES, QUIET_ZONE_MODULES);
  svg.querySelectorAll('path').forEach((path) => {
    context.fillStyle = path.getAttribute('fill') || '#000000';
    context.fill(new Path2D(path.getAttribute('d') || ''));
  });

  const png = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/png')
  );
  if (!png) throw new Error('The QR code could not be made a PNG');
  return png;
}
