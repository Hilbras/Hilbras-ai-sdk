import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { ensureBudget } from "@/budgets/service";
import { listCredentials } from "@/credentials/service";
import { listApiKeys } from "@/keys/service";
import { listUsage } from "@/usage/service";
import { workspaceFor } from "@/workspaces";

export const dynamic = "force-dynamic";

const usd = (value: string | number) => `$${Number(value).toFixed(4)}`;

export default async function Dashboard() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect("/");

  const workspace = await workspaceFor(session.user);
  const [budget, usage, keys, credentials] = await Promise.all([
    ensureBudget(workspace.id),
    listUsage(workspace.id, 10),
    listApiKeys(workspace.id),
    listCredentials(workspace.id),
  ]);

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 px-6 py-12">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm uppercase tracking-widest text-neutral-500">Workspace</p>
          <h1 className="text-3xl font-semibold tracking-tight">{workspace.name}</h1>
        </div>
        <p className="text-sm text-neutral-400">{session.user.email}</p>
      </header>

      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-neutral-800 p-5">
          <p className="text-sm text-neutral-500">Budget</p>
          <p className="mt-1 text-2xl font-semibold">
            {budget ? `${usd(budget.spentUsd)} / ${usd(budget.limitUsd)}` : "Unlimited"}
          </p>
          {budget ? (
            <p className="mt-1 text-xs text-neutral-500">Reserved {usd(budget.reservedUsd)}</p>
          ) : null}
        </div>
        <div className="rounded-xl border border-neutral-800 p-5">
          <p className="text-sm text-neutral-500">API keys</p>
          <p className="mt-1 text-2xl font-semibold">{keys.length}</p>
        </div>
        <div className="rounded-xl border border-neutral-800 p-5">
          <p className="text-sm text-neutral-500">Providers</p>
          <p className="mt-1 text-2xl font-semibold">{credentials.length}</p>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">Recent usage</h2>
        {usage.length === 0 ? (
          <p className="text-sm text-neutral-400">No requests yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-neutral-800">
            <table className="w-full text-left text-sm">
              <thead className="bg-neutral-900 text-neutral-400">
                <tr>
                  <th className="px-4 py-2 font-medium">Model</th>
                  <th className="px-4 py-2 font-medium">Tokens</th>
                  <th className="px-4 py-2 font-medium">Cost</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {usage.map((event) => (
                  <tr key={event.id} className="border-t border-neutral-800">
                    <td className="px-4 py-2">{event.model}</td>
                    <td className="px-4 py-2">{event.inputTokens + event.outputTokens}</td>
                    <td className="px-4 py-2">{usd(event.costUsd)}</td>
                    <td className="px-4 py-2">{event.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">API keys</h2>
        {keys.length === 0 ? (
          <p className="text-sm text-neutral-400">No active keys.</p>
        ) : (
          <ul className="divide-y divide-neutral-800 rounded-xl border border-neutral-800">
            {keys.map((key) => (
              <li key={key.id} className="flex items-center justify-between px-4 py-3 text-sm">
                <span>{key.name}</span>
                <code className="text-neutral-400">{key.prefix}</code>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">Providers</h2>
        {credentials.length === 0 ? (
          <p className="text-sm text-neutral-400">No provider credentials.</p>
        ) : (
          <ul className="divide-y divide-neutral-800 rounded-xl border border-neutral-800">
            {credentials.map((credential) => (
              <li key={credential.provider} className="flex items-center justify-between px-4 py-3 text-sm">
                <span>{credential.provider}</span>
                <span className="text-neutral-400">v{credential.keyVersion}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
