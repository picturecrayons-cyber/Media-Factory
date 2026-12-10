export class CompromisedPasswordError extends Error {
  readonly occurrences: number;

  constructor(occurrences: number) {
    super("This password appears in a known data breach. Choose a different password.");
    this.name = "CompromisedPasswordError";
    this.occurrences = occurrences;
  }
}

export class PasswordSecurityCheckUnavailableError extends Error {
  constructor() {
    super("Password safety could not be checked. Please try again.");
    this.name = "PasswordSecurityCheckUnavailableError";
  }
}

type PasswordSecurityDependencies = {
  fetcher?: typeof fetch;
  cryptoProvider?: Pick<Crypto, "subtle">;
  timeoutMs?: number;
};

/**
 * Free, privacy-preserving Pwned Passwords lookup.
 * The password is hashed locally; only its first five SHA-1 hex characters
 * are sent to HIBP. The complete hash comparison is performed locally.
 *
 * This is application-level defense-in-depth, not Supabase Auth's
 * plan-gated leaked-password protection setting.
 */
export async function assertPasswordNotBreached(
  password: string,
  dependencies: PasswordSecurityDependencies = {},
): Promise<void> {
  const cryptoProvider = dependencies.cryptoProvider ?? globalThis.crypto;
  const fetcher = dependencies.fetcher ?? globalThis.fetch;
  const timeoutMs = dependencies.timeoutMs ?? 8000;

  if (!password || !cryptoProvider?.subtle || typeof fetcher !== "function") {
    throw new PasswordSecurityCheckUnavailableError();
  }

  let hash: string;
  try {
    const digest = await cryptoProvider.subtle.digest(
      "SHA-1",
      new TextEncoder().encode(password),
    );
    hash = Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("").toUpperCase();
  } catch {
    throw new PasswordSecurityCheckUnavailableError();
  }

  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetcher(
      `https://api.pwnedpasswords.com/range/${prefix}`,
      {
        method: "GET",
        headers: { "Add-Padding": "true" },
        cache: "no-store",
        signal: controller.signal,
      },
    );

    if (!response.ok) {
      throw new Error("Pwned Passwords lookup failed");
    }

    const rows = (await response.text()).split(/\r?\n/);
    for (const row of rows) {
      const separator = row.indexOf(":");
      if (separator < 0) continue;

      const returnedSuffix = row.slice(0, separator).trim().toUpperCase();
      if (returnedSuffix !== suffix) continue;

      const occurrences = Number(row.slice(separator + 1).trim());
      if (Number.isSafeInteger(occurrences) && occurrences > 0) {
        throw new CompromisedPasswordError(occurrences);
      }
    }
  } catch (error) {
    if (error instanceof CompromisedPasswordError) throw error;
    throw new PasswordSecurityCheckUnavailableError();
  } finally {
    clearTimeout(timeout);
  }
}
