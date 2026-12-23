import { ZipArchive } from "archiver";

export type ZipEntry = { name: string; buffer: Buffer };

/**
 * Stream a ZIP file made from entries. Images are already compressed, so the
 * archive stores them without extra compression.
 */
export function createZipStream(produce: () => AsyncIterable<ZipEntry>): ReadableStream<Uint8Array> {
  const archive = new ZipArchive({ zlib: { level: 0 } });

  return new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const fail = (error: unknown) => {
        if (closed) return;
        closed = true;
        controller.error(error instanceof Error ? error : new Error(String(error)));
      };

      archive.on("data", (chunk: Buffer) => {
        if (!closed) controller.enqueue(new Uint8Array(chunk));
      });
      archive.on("warning", (error) => {
        // Missing files are reported per entry by the producer; other warnings are fatal.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") fail(error);
      });
      archive.on("error", fail);
      archive.on("end", () => {
        if (closed) return;
        closed = true;
        controller.close();
      });

      void (async () => {
        try {
          for await (const entry of produce()) {
            archive.append(entry.buffer, { name: entry.name });
          }
          await archive.finalize();
        } catch (error) {
          fail(error);
          archive.abort();
        }
      })();
    },
    cancel() {
      archive.abort();
    },
  });
}
