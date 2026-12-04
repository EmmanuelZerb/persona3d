declare module 'clmtrackr' {
  const clm: { tracker: new (params?: Record<string, unknown>) => unknown; version: string };
  export default clm;
}
