/** A file as a streamed response body: sent in pieces, so a video is not held to the size limit some hosts put on a whole answer. */
export function streamed(data: Uint8Array): ReadableStream<Uint8Array> {
  const PIECE = 256 * 1024;
  let at = 0;
  return new ReadableStream({
    pull(c) {
      if (at >= data.length) return c.close();
      c.enqueue(new Uint8Array(data.subarray(at, at + PIECE)));
      at += PIECE;
    },
  });
}
