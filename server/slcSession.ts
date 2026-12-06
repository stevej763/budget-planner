/** The Student Finance password and secret answer. Held in memory only, never written to disk. */
export interface SlcSecrets {
  password: string;
  secretAnswer: string;
}

/**
 * Keeps the Student Finance login for the life of the server process. A restart forgets it, so the user
 * types it again. JavaScript can't reliably wipe strings from memory; clearing drops our reference.
 */
export class SlcSession {
  private secrets: SlcSecrets | null = null;

  set(secrets: SlcSecrets) {
    this.secrets = { ...secrets };
  }

  get(): SlcSecrets | null {
    return this.secrets;
  }

  clear() {
    this.secrets = null;
  }

  get has(): boolean {
    return this.secrets !== null;
  }
}
