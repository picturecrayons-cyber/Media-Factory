import { useMutation } from "@tanstack/react-query";
import { diagnoseProductionOciStorage } from "@/lib/bridge/dit-agent";

type CleanupResult = {
  attempted: boolean;
  deleted: boolean;
  absentAfterCleanup: boolean;
  error: string | null;
};

export function ProductionOciDiagnosticPanel() {
  const diagnostic = useMutation({ mutationFn: () => diagnoseProductionOciStorage() });
  const result = diagnostic.data;
  const cleanup = result?.cleanup;
  const primaryCleanup = cleanup?.primary as CleanupResult | undefined;
  const recoveryCleanup = cleanup?.recovery as CleanupResult | undefined;

  return (
    <section aria-labelledby="oci-diagnostic-title" className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="oci-diagnostic-title" className="text-base font-semibold">Production OCI storage diagnostic</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Runs a real, bounded test: temporary Primary upload, SHA-256 read-back, Recovery copy,
            second checksum, then deletion and absence verification in both buckets.
          </p>
        </div>
        <button
          type="button"
          disabled={diagnostic.isPending}
          onClick={() => {
            if (window.confirm("Run the Production OCI test? It will create temporary diagnostic objects in Primary and Recovery, then attempt to delete and verify both.")) {
              diagnostic.mutate();
            }
          }}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-fg disabled:cursor-not-allowed disabled:opacity-60"
        >
          {diagnostic.isPending ? "Running diagnostic…" : "Run OCI diagnostic"}
        </button>
      </div>

      {diagnostic.isError ? (
        <p role="alert" className="mt-4 rounded-lg border border-red-500/40 p-3 text-sm text-red-700">
          Diagnostic request failed: {diagnostic.error instanceof Error ? diagnostic.error.message : "Unknown error"}.
          No successful cleanup is claimed; inspect the exact diagnostic prefix in OCI before retrying.
        </p>
      ) : null}

      {result ? (
        <div className="mt-4 space-y-3 text-sm">
          <p className={result.passed ? "font-semibold text-green-700" : "font-semibold text-red-700"}>
            {result.passed ? "Diagnostic passed — cleanup verified." : "Diagnostic failed or cleanup is unverified."}
          </p>
          <dl className="grid gap-2 sm:grid-cols-2">
            <div><dt className="text-muted">OCI authentication</dt><dd>{result.authenticated ? "Verified" : "Not verified"}</dd></div>
            <div><dt className="text-muted">Private key / fingerprint</dt><dd>{result.privateKeyValid && result.fingerprintMatches ? "Valid; fingerprint matches" : "Not verified"}</dd></div>
            <div><dt className="text-muted">Primary</dt><dd>{result.primary.uploaded ? `Uploaded · ${result.primary.byteSize} bytes · SHA-256 ${result.primary.sha256}` : "Not verified"}</dd></div>
            <div><dt className="text-muted">Recovery</dt><dd>{result.recovery.copied ? `Copied · ${result.recovery.byteSize} bytes · SHA-256 ${result.recovery.sha256}` : "Not verified"}</dd></div>
          </dl>
          <div className="rounded-lg border border-line p-3">
            <p className="font-semibold">Cleanup verification</p>
            {[["Primary", primaryCleanup], ["Recovery", recoveryCleanup]].map(([label, item]) => {
              const state = item as CleanupResult | undefined;
              return (
                <p key={label as string} className="mt-1">
                  {label as string}: {state?.absentAfterCleanup ? "Object absence verified" : "NOT VERIFIED"}
                  {state?.error ? ` — ${state.error}` : ""}
                  {state?.attempted && state.deleted ? " (delete accepted)" : ""}
                </p>
              );
            })}
          </div>
          {result.operationError ? <p role="alert" className="text-red-700">Test error: {result.operationError}</p> : null}
          <p className="text-xs text-muted">Executed: {result.executedAt}. Credentials are never displayed.</p>
        </div>
      ) : null}
    </section>
  );
}
