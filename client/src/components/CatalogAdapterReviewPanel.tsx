import type { ReactNode } from "react";

type CatalogAdapterReviewPanelProps = {
  children?: ReactNode;
};

/**
 * Milestone 2 UI boundary. This is intentionally unmounted until the
 * owner-scoped tRPC inspection and promotion procedures are implemented.
 */
export default function CatalogAdapterReviewPanel({ children }: CatalogAdapterReviewPanelProps) {
  return (
    <section className="ryze-glass rounded-2xl p-4 sm:p-5" data-testid="catalog-adapter-review-panel">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-200">Governed adapter review</p>
          <h2 className="mt-1 text-lg font-semibold text-slate-100">Proposal inspection and promotion</h2>
          <p className="mt-2 text-sm leading-6 text-slate-400">Owner approval, exact proposal hashes, registered recipes, and rollback evidence will be required before activation.</p>
        </div>
        <span className="rounded-full border border-amber-300/25 px-2 py-1 text-xs text-amber-100">Scaffold only</span>
      </div>
      {children ? <div className="mt-4">{children}</div> : null}
    </section>
  );
}
