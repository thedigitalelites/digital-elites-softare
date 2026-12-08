"use client";

import { CalendarCheck } from "lucide-react";
import Link from "next/link";
import { startTransition, useOptimistic, useState, type DragEvent } from "react";
import { moveDealAction } from "@/actions/sales";
import { formatDate, isOverdue } from "@/lib/format";
import { formatMoney, weighted } from "@/lib/money";
import { dealRef } from "@/lib/sales";
import { Avatar, StatusDot } from "./ui";

export type PipelineDeal = {
  id: string;
  number: number;
  title: string;
  /** Null when the viewer's role may not see deal values. */
  amount: number | null;
  stageId: string;
  position: number;
  expectedCloseDate: string | null;
  clientName: string | null;
  ownerId: string | null;
  ownerName: string | null;
  nextDue: string | null;
};

type Stage = { id: string; name: string; color: string; probability: number };
type Move = { id: string; stageId: string; position: number };

const byPosition = (a: PipelineDeal, b: PipelineDeal) => a.position - b.position || a.number - b.number;

/**
 * The pipeline as a board: one column per stage, deals as cards. Dragging a
 * card to another column changes its stage; the move shows at once and is
 * then saved. The stage buttons on the deal page do the same for keyboard
 * and touch use.
 */
export function PipelineBoard({
  stages,
  deals,
  currency,
  today,
  money,
  canMove,
}: {
  stages: Stage[];
  deals: PipelineDeal[];
  currency: string;
  today: string;
  /** False when the viewer's role may not see deal values: totals and card values are left out. */
  money: boolean;
  /** False when the viewer's role may not edit deals: cards cannot be dragged. */
  canMove: boolean;
}) {
  const [optimistic, applyMove] = useOptimistic(deals, (state: PipelineDeal[], move: Move) =>
    state.map((d) => (d.id === move.id ? { ...d, stageId: move.stageId, position: move.position } : d)),
  );
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function drop(stageId: string, beforeId: string | null) {
    const dealId = dragging;
    setDragging(null);
    setOver(null);
    if (!dealId || dealId === beforeId) return;
    const column = optimistic.filter((d) => d.stageId === stageId && d.id !== dealId).sort(byPosition);
    const index = beforeId ? column.findIndex((d) => d.id === beforeId) : -1;
    let position: number;
    if (index >= 0) {
      const next = column[index];
      const prev = column[index - 1];
      position = prev ? (prev.position + next.position) / 2 : next.position - 1000;
    } else {
      const last = column[column.length - 1];
      position = last ? last.position + 1000 : 1000;
    }
    setError(null);
    startTransition(async () => {
      applyMove({ id: dealId, stageId, position });
      const result = await moveDealAction(dealId, stageId, position);
      if (result.error) setError(result.error);
    });
  }

  const allow = (event: DragEvent) => {
    if (dragging) event.preventDefault();
  };

  return (
    <div>
      {error ? (
        <p role="alert" className="alert alert-error mb-3">
          {error}
        </p>
      ) : null}
      <div className="flex gap-3 overflow-x-auto pb-4">
        {stages.map((stage) => {
          const column = optimistic.filter((d) => d.stageId === stage.id).sort(byPosition);
          const total = column.reduce((sum, d) => sum + (d.amount ?? 0), 0);
          return (
            <section
              key={stage.id}
              aria-label={`${stage.name}, ${column.length} deals`}
              onDragOver={(e) => {
                allow(e);
                if (dragging) setOver(stage.id);
              }}
              onDrop={(e) => {
                e.preventDefault();
                drop(stage.id, null);
              }}
              className={`flex w-[17.5rem] shrink-0 flex-col rounded-xl p-2 transition-colors ${
                over === stage.id ? "bg-brand-soft" : "bg-canvas"
              }`}
            >
              <header className="px-1.5 pb-2 pt-1">
                <h3 className="flex items-center gap-2 font-bold text-ink">
                  <StatusDot color={stage.color} />
                  <span className="truncate">{stage.name}</span>
                  <span className="tabular ml-auto font-semibold text-muted">{column.length}</span>
                </h3>
                {money ? (
                  <p className="tabular mt-0.5 text-[0.9rem] text-muted">
                    {formatMoney(total, currency)}
                    <span title={`${stage.probability}% chance of winning at this stage`}>
                      , {formatMoney(weighted(total, stage.probability), currency)} weighted
                    </span>
                  </p>
                ) : null}
              </header>
              <ul className="flex min-h-16 flex-1 flex-col gap-2">
                {column.map((deal) => {
                  const late = isOverdue(deal.expectedCloseDate, today, false);
                  const followUpLate = isOverdue(deal.nextDue, today, false);
                  return (
                    <li
                      key={deal.id}
                      onDragOver={allow}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        drop(stage.id, deal.id);
                      }}
                    >
                      <Link
                        href={`/sales/deals/${deal.id}`}
                        draggable={canMove}
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", deal.id);
                          setDragging(deal.id);
                        }}
                        onDragEnd={() => {
                          setDragging(null);
                          setOver(null);
                        }}
                        className={`block cursor-grab rounded-lg border border-line bg-surface p-2.5 hover:border-line-strong active:cursor-grabbing ${
                          dragging === deal.id ? "opacity-40" : ""
                        }`}
                      >
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="tabular text-[0.84rem] font-semibold text-muted">{dealRef(deal.number)}</span>
                          {deal.amount !== null ? <span className="tabular font-bold text-ink">{formatMoney(deal.amount, currency)}</span> : null}
                        </span>
                        <span className="mt-0.5 block font-semibold leading-snug text-ink">{deal.title}</span>
                        {deal.clientName ? <span className="block truncate text-body">{deal.clientName}</span> : null}
                        <span className="mt-2.5 flex items-end gap-2 text-[0.9rem]">
                          <span className="flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-0.5 whitespace-nowrap">
                            {deal.nextDue ? (
                              <span
                                className={`tabular inline-flex items-center gap-1 ${followUpLate ? "font-semibold text-danger" : "text-muted"}`}
                                title="Next follow-up"
                              >
                                <CalendarCheck size={13} aria-hidden />
                                {formatDate(deal.nextDue, today)}
                              </span>
                            ) : (
                              <span className="text-warn">No next step</span>
                            )}
                            {deal.expectedCloseDate ? (
                              <span className={`tabular ${late ? "font-semibold text-danger" : "text-muted"}`} title="Expected close">
                                Close {formatDate(deal.expectedCloseDate, today)}
                              </span>
                            ) : null}
                          </span>
                          <span className="shrink-0">
                            {deal.ownerId && deal.ownerName ? <Avatar id={deal.ownerId} name={deal.ownerName} /> : null}
                          </span>
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
