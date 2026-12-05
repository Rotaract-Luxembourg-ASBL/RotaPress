import { connect, createServer, type AddressInfo, type Socket } from "node:net";

/**
 * A loopback TCP relay in front of a test database. It counts every connection a
 * pool opens through it, on either engine, and can refuse new connections to act as
 * an unavailable database. The relay's URL keeps the target's account and database.
 */
export async function startConnectionRelay(target: string) {
  const destination = new URL(target);
  if (!["127.0.0.1", "localhost"].includes(destination.hostname))
    throw new Error("The connection relay only forwards to a local test database.");
  const sockets = new Set<Socket>();
  let opened = 0;
  let refusing = false;
  const server = createServer((client) => {
    opened += 1;
    if (refusing) {
      client.destroy();
      return;
    }
    const upstream = connect(Number(destination.port), destination.hostname);
    const close = () => {
      for (const socket of [client, upstream]) {
        socket.destroy();
        sockets.delete(socket);
      }
    };
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on("error", close).on("close", close);
    }
    client.pipe(upstream).pipe(client);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const relayed = new URL(destination);
  relayed.hostname = "127.0.0.1";
  relayed.port = String((server.address() as AddressInfo).port);
  return {
    url: relayed.toString(),
    /** Connections opened through the relay so far, refused ones included. */
    opened: () => opened,
    /** Refuses (true) or forwards (false) new connections. */
    refuse(value: boolean) {
      refusing = value;
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

export type ConnectionRelay = Awaited<ReturnType<typeof startConnectionRelay>>;
