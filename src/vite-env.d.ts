interface ImportMetaEnv {
  /** For development and tests only: relays instead of the default ones, separated by commas */
  readonly VITE_RELAYS?: string;
  /** For tests only: another chain endpoint for the public donation page */
  readonly VITE_RPC_URL?: string;
  /** For tests only: one more trusted certificate authority. The donation contract then has another address. */
  readonly VITE_TEST_ROOT?: string;
}
