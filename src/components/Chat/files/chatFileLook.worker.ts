import { drawChatFileLook } from './chatFileLookDrawing';

/** Makes the previews of a file that will be sent, away from the page. */
self.onmessage = async (
  event: MessageEvent<{ picture: Blob | ImageBitmap; withSmall: boolean }>
) => {
  const { picture, withSmall } = event.data;
  try {
    const bitmap =
      picture instanceof Blob ? await createImageBitmap(picture) : picture;
    self.postMessage(await drawChatFileLook(bitmap, withSmall));
  } catch {
    self.postMessage({});
  }
};
