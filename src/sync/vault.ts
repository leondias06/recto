/**
 * End-to-end encryption for everything Recto syncs.
 *
 * Your passphrase never leaves the device. It is stretched with PBKDF2
 * (600,000 rounds of SHA-256) into an AES-256-GCM key, and every file is
 * encrypted with a fresh random IV before upload. The sync server only ever
 * stores ciphertext, so neither the storage provider nor anyone reading the
 * bucket can see your PDFs, notes or reading history.
 *
 * File format: "RCT1" | 12-byte IV | AES-GCM ciphertext (includes the auth tag).
 */

const MAGIC = new TextEncoder().encode('RCT1');
const ITERATIONS = 600_000;
const CHECK_TEXT = 'recto-vault-check-v1';

export interface VaultHeader {
  version: 1;
  /** Base64 salt. Not secret. */
  salt: string;
  iterations: number;
  /** An encrypted known string, used to tell a wrong passphrase from a corrupt file. */
  check: string;
}

const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export class WrongPassphraseError extends Error {
  constructor() {
    super('That passphrase does not unlock your library.');
  }
}

export class Vault {
  private constructor(private key: CryptoKey) {}

  /**
   * A non-extractable key can be kept in IndexedDB so you don't retype the
   * passphrase on every visit. The raw key bytes can never be read back out.
   */
  get cryptoKey(): CryptoKey {
    return this.key;
  }

  static fromKey(key: CryptoKey): Vault {
    return new Vault(key);
  }

  static async deriveKey(passphrase: string, salt: Uint8Array, iterations = ITERATIONS): Promise<CryptoKey> {
    const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
  }

  /** Make a brand-new vault for a first-time passphrase. */
  static async create(passphrase: string, iterations = ITERATIONS): Promise<{ vault: Vault; header: VaultHeader }> {
    if (passphrase.length < 8) throw new Error('Use a passphrase of at least 8 characters.');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const vault = new Vault(await Vault.deriveKey(passphrase, salt, iterations));
    const check = toB64(await vault.encrypt(new TextEncoder().encode(CHECK_TEXT)));
    return { vault, header: { version: 1, salt: toB64(salt), iterations, check } };
  }

  /** Unlock an existing vault, or throw WrongPassphraseError. */
  static async open(passphrase: string, header: VaultHeader): Promise<Vault> {
    const vault = new Vault(await Vault.deriveKey(passphrase, fromB64(header.salt), header.iterations));
    try {
      const plain = new TextDecoder().decode(await vault.decrypt(fromB64(header.check)));
      if (plain !== CHECK_TEXT) throw new WrongPassphraseError();
    } catch {
      throw new WrongPassphraseError();
    }
    return vault;
  }

  async encrypt(plain: Uint8Array | ArrayBuffer): Promise<Uint8Array> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, plain as BufferSource));
    const out = new Uint8Array(MAGIC.length + iv.length + ct.length);
    out.set(MAGIC, 0);
    out.set(iv, MAGIC.length);
    out.set(ct, MAGIC.length + iv.length);
    return out;
  }

  async decrypt(sealed: Uint8Array): Promise<Uint8Array> {
    for (let i = 0; i < MAGIC.length; i++) if (sealed[i] !== MAGIC[i]) throw new Error('Not a Recto encrypted file.');
    const iv = sealed.slice(MAGIC.length, MAGIC.length + 12);
    const ct = sealed.slice(MAGIC.length + 12);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, this.key, ct));
  }

  async encryptJson(value: unknown): Promise<Uint8Array> {
    return this.encrypt(new TextEncoder().encode(JSON.stringify(value)));
  }

  async decryptJson<T>(sealed: Uint8Array): Promise<T> {
    return JSON.parse(new TextDecoder().decode(await this.decrypt(sealed))) as T;
  }
}
