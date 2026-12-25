import { PassThrough, type Readable } from 'node:stream';

export function cancelSafeStream(source: Readable): Readable {
  const output = new PassThrough();
  let answered = false;
  source.once('response', () => {
    answered = true;
  });
  source.on('error', (error) => output.destroy(error));
  output.on('close', () => {
    if (source.readableEnded) return;
    if (answered) source.destroy();
    else source.once('response', () => setImmediate(() => source.destroy()));
  });
  return source.pipe(output);
}
