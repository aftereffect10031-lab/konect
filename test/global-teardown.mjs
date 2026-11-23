export default async function globalTeardown() {
  const instance = globalThis.__KONECT_PG__;
  if (instance) await instance.stop();
}
