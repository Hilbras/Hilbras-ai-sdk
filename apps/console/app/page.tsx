export default function Home() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col justify-center gap-4 px-6">
      <p className="text-sm uppercase tracking-widest text-neutral-500">Hilbras</p>
      <h1 className="text-4xl font-semibold tracking-tight">Console</h1>
      <p className="text-neutral-400">
        Workspaces, API keys, budgets, and usage. The control plane is being built in M3.
      </p>
      <a className="text-sm text-blue-400 underline underline-offset-4" href="/api/health">
        Health check
      </a>
    </main>
  );
}
