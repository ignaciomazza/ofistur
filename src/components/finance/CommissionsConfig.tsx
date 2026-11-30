"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Spinner from "@/components/Spinner";
import { toast } from "react-toastify";
import { useAuth } from "@/context/AuthContext";
import { authFetch } from "@/utils/authFetch";
import { toDateKeyInBuenosAiresLegacySafe } from "@/lib/buenosAiresDate";
import {
  COMMISSION_BASIS_LABELS,
  isCommissionBasis,
  type CommissionBasis,
} from "@/types/commission";
import {
  calculateAgencyShare,
  selectCommissionBase,
} from "@/lib/earnings/commissionMath";

type User = {
  id_user: number;
  first_name: string;
  last_name: string;
  role: string;
  id_agency: number;
};

type ShareRow = { beneficiary_user_id: number; percent: string };

type RuleSet = {
  id_rule_set: number;
  owner_user_id: number;
  valid_from: string | null; // ISO
  own_pct: string; // Decimal devuelto por Prisma
  basis: CommissionBasis;
  shares: { beneficiary_user_id: number; percent: string }[];
};

const commissionBases: CommissionBasis[] = ["PROFIT", "SALE", "COST"];
const exampleAmounts = { sale: 1000, cost: 800, margin: 200 };
const formatExample = (amount: number) =>
  `$${new Intl.NumberFormat("es-AR").format(amount)}`;

function fmtDateISOtoYMD(iso: string | null): string {
  if (!iso) return "";
  return toDateKeyInBuenosAiresLegacySafe(iso) ?? "";
}

function getActiveVersion(history: RuleSet[]) {
  const now = Date.now();
  return history.find(
    (version) => !version.valid_from || Date.parse(version.valid_from) <= now,
  );
}

function TrashIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      className={className}
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0"
      />
    </svg>
  );
}

export default function CommissionsConfig() {
  const { token } = useAuth();
  const [loading, setLoading] = useState(true);

  const [users, setUsers] = useState<User[]>([]);
  const [selectedOwner, setSelectedOwner] = useState<number>(0);

  const [ownPct, setOwnPct] = useState<string>("100");
  const [basis, setBasis] = useState<CommissionBasis>("PROFIT");
  const [validFrom, setValidFrom] = useState<string>("");
  const [rows, setRows] = useState<ShareRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<number | null>(null);

  const [history, setHistory] = useState<RuleSet[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const activeVersion = getActiveVersion(history);

  const owner = useMemo(
    () => users.find((u) => u.id_user === selectedOwner),
    [users, selectedOwner],
  );

  const availableBeneficiaries = useMemo(
    () => users.filter((u) => u.id_user !== selectedOwner),
    [users, selectedOwner],
  );

  const parsePercent = (value: string) => {
    const num = Number(value);
    return Number.isFinite(num) ? num : 0;
  };
  const isPercentValid = (value: string) =>
    value === "" || Number.isFinite(Number(value));
  const sumShares = rows.reduce((a, b) => a + parsePercent(b.percent), 0);
  const ownerPctValue = parsePercent(ownPct);
  const ownerPctValid = isPercentValid(ownPct);
  const rowsValid = rows.every((row) => isPercentValid(row.percent));
  const totalAssigned = ownerPctValue + sumShares;
  const overLimit = totalAssigned > 100.0001;
  const overage = Math.max(0, totalAssigned - 100);
  const totalAssignedClamped = Math.min(100, Math.max(0, totalAssigned));
  const hasOwner = selectedOwner > 0;
  const canSave =
    hasOwner &&
    !loadingHistory &&
    !overLimit &&
    ownerPctValue >= 0 &&
    ownerPctValid &&
    rowsValid;

  useEffect(() => {
    if (!token) return;
    (async () => {
      try {
        setLoading(true);
        const r = await authFetch("/api/users", { cache: "no-store" }, token);
        if (!r.ok) throw new Error("Error al cargar usuarios");
        const us: User[] = await r.json();
        setUsers(us);
      } catch (e) {
        const err = e as Error;
        toast.error(err.message || "Error");
      } finally {
        setLoading(false);
      }
    })();
  }, [token]);

  const populateForm = useCallback((version?: RuleSet, editing = false) => {
    setOwnPct(version ? String(Number(version.own_pct)) : "100");
    setBasis(version?.basis ?? "PROFIT");
    setValidFrom(editing && version ? fmtDateISOtoYMD(version.valid_from) : "");
    setRows(
      (version?.shares ?? []).map((share) => ({
        beneficiary_user_id: share.beneficiary_user_id,
        percent: String(Number(share.percent)),
      })),
    );
    setEditingRuleId(editing && version ? version.id_rule_set : null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setHistory([]);
    populateForm();
    if (!token || !selectedOwner) {
      setLoadingHistory(false);
      return;
    }
    setLoadingHistory(true);
    (async () => {
      try {
        const r = await authFetch(
          `/api/commissions?userId=${selectedOwner}`,
          { cache: "no-store" },
          token,
        );
        if (!r.ok) throw new Error("Error al cargar reglas");
        const list: RuleSet[] = await r.json();
        if (!cancelled) {
          setHistory(list);
          populateForm(getActiveVersion(list));
        }
      } catch (e) {
        const err = e as Error;
        if (!cancelled) toast.error(err.message || "Error");
      } finally {
        if (!cancelled) setLoadingHistory(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, selectedOwner, populateForm]);

  async function saveRule() {
    if (!selectedOwner) {
      toast.error("Selecciona un usuario");
      return;
    }
    if (!ownerPctValid || !rowsValid) {
      toast.error("Revisa los porcentajes antes de guardar");
      return;
    }
    if (ownerPctValue < 0) {
      toast.error("El porcentaje del vendedor debe ser mayor o igual a cero");
      return;
    }
    if (overLimit) {
      toast.error("La suma de porcentajes no puede superar 100%");
      return;
    }
    setSaving(true);
    try {
      const editingVersion = history.find(
        (version) => version.id_rule_set === editingRuleId,
      );
      const changeDate =
        validFrom &&
        validFrom !== fmtDateISOtoYMD(editingVersion?.valid_from ?? null);
      const payload = {
        owner_user_id: selectedOwner,
        own_pct: ownerPctValue,
        basis,
        valid_from: changeDate ? validFrom : undefined,
        shares: rows
          .map((r) => ({
            beneficiary_user_id: r.beneficiary_user_id,
            percent: parsePercent(r.percent),
          }))
          .filter((r) => r.beneficiary_user_id && r.percent > 0),
      };

      const response = await authFetch(
        editingRuleId
          ? `/api/commissions/${editingRuleId}`
          : "/api/commissions",
        {
          method: editingRuleId ? "PUT" : "POST",
          body: JSON.stringify(payload),
        },
        token,
      );
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "No se pudo guardar la versión");
      }
      const saved: RuleSet = await response.json();
      const updatedHistory = [
        saved,
        ...history.filter(
          (version) => version.id_rule_set !== saved.id_rule_set,
        ),
      ];
      updatedHistory.sort(
        (a, b) =>
          (b.valid_from ?? "").localeCompare(a.valid_from ?? "") ||
          b.id_rule_set - a.id_rule_set,
      );
      setHistory(updatedHistory);
      populateForm(getActiveVersion(updatedHistory));
      toast.success(editingRuleId ? "Versión actualizada" : "Versión creada");
    } catch (e) {
      const err = e as Error;
      toast.error(err.message || "Error guardando");
    } finally {
      setSaving(false);
    }
  }

  function startEditVersion(rs: RuleSet) {
    populateForm(rs, true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function deleteVersion(ruleId: number) {
    if (!confirm("¿Eliminar esta versión de la regla?")) return;
    setSaving(true);
    try {
      const r = await authFetch(
        `/api/commissions/${ruleId}`,
        { method: "DELETE" },
        token,
      );
      if (!r.ok) {
        const er = await r.json().catch(() => ({}));
        throw new Error(er.error || "No se pudo eliminar");
      }
      toast.success("Versión eliminada");
      const remaining = history.filter(
        (version) => version.id_rule_set !== ruleId,
      );
      setHistory(remaining);
      if (editingRuleId === ruleId) populateForm(getActiveVersion(remaining));
    } catch (e) {
      const err = e as Error;
      toast.error(err.message || "Error eliminando");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">Reglas de comisión</h2>
          {editingRuleId && (
            <span className="rounded-full border border-amber-200/40 bg-amber-100/20 px-2 py-0.5 text-xs text-amber-900 dark:text-amber-100">
              Editando versión
            </span>
          )}
        </div>
        <p className="text-sm opacity-70">
          La fecha de creación de cada reserva determina qué versión se aplica.
        </p>
      </div>

      <div className="rounded-3xl border border-white/10 bg-white/10 p-4 backdrop-blur">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="commission-owner" className="mb-1 block">
              Vendedor de la reserva
            </label>
            <select
              id="commission-owner"
              value={selectedOwner}
              disabled={saving}
              onChange={(e) => setSelectedOwner(Number(e.target.value))}
              className="w-full min-w-0 rounded-2xl bg-white/10 px-4 py-2 dark:text-white"
            >
              <option value={0}>Seleccionar...</option>
              {users.map((u) => (
                <option key={u.id_user} value={u.id_user}>
                  {u.first_name} {u.last_name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="commission-valid-from" className="mb-1 block">
              Vigente desde
            </label>
            <input
              id="commission-valid-from"
              type="date"
              value={validFrom}
              onChange={(e) => setValidFrom(e.target.value)}
              disabled={!hasOwner}
              className="w-full min-w-0 rounded-2xl bg-white/10 px-4 py-2 disabled:cursor-not-allowed disabled:opacity-60 dark:text-white"
            />
            <p className="mt-1 text-xs opacity-60">
              {editingRuleId
                ? "La edición también afecta a las reservas de esta vigencia."
                : "Dejá la fecha vacía para que rija desde ahora."}
            </p>
          </div>

          <div>
            <label htmlFor="commission-basis" className="mb-1 block">
              Base de comisión
            </label>
            <select
              id="commission-basis"
              value={basis}
              onChange={(event) => {
                const value = event.target.value;
                if (isCommissionBasis(value)) setBasis(value);
              }}
              disabled={!hasOwner || loadingHistory}
              className="w-full min-w-0 rounded-2xl bg-white/10 px-4 py-2 disabled:cursor-not-allowed disabled:opacity-60 dark:text-white"
            >
              {commissionBases.map((option) => (
                <option key={option} value={option}>
                  {COMMISSION_BASIS_LABELS[option]}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="commission-seller-pct" className="mb-1 block">
              % del vendedor
            </label>
            <input
              id="commission-seller-pct"
              type="number"
              min={0}
              max={100}
              step={0.01}
              inputMode="decimal"
              value={ownPct}
              onChange={(e) => setOwnPct(e.target.value)}
              disabled={!hasOwner}
              className="w-full min-w-0 rounded-2xl bg-white/10 px-4 py-2 disabled:cursor-not-allowed disabled:opacity-60 dark:text-white"
            />
          </div>
        </div>

        <section
          aria-label="Ejemplo de cálculo"
          className="mt-4 space-y-2 rounded-2xl border border-white/10 bg-white/10 p-3 text-sm"
        >
          <p>
            Si la venta es de $1.000, el costo es de $800 y la ganancia neta es
            de $200, un vendedor con 10% cobra lo siguiente en cada base, sin
            comisiones de líderes.
          </p>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {commissionBases.map((option) => {
              const base = selectCommissionBase(option, exampleAmounts);
              const sellerCommission = base * 0.1;
              const agencyShare = calculateAgencyShare({
                margin: exampleAmounts.margin,
                sellerCommission,
              });
              return (
                <li
                  key={option}
                  className={`border-t border-white/10 p-2 ${option === basis ? "bg-white/10" : ""}`}
                >
                  <p className="mb-1 font-medium">
                    {COMMISSION_BASIS_LABELS[option]}
                  </p>
                  <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 tabular-nums">
                    <dt>Importe base</dt>
                    <dd className="text-right">{formatExample(base)}</dd>
                    <dt>Vendedor (10%)</dt>
                    <dd className="text-right">
                      {formatExample(sellerCommission)}
                    </dd>
                    <dt>Agencia</dt>
                    <dd className="text-right">{formatExample(agencyShare)}</dd>
                  </dl>
                </li>
              );
            })}
          </ul>
          <p className="text-xs opacity-70">
            La agencia conserva la ganancia neta después de restar las
            comisiones del vendedor y de los líderes.
          </p>
        </section>
      </div>

      <div className="rounded-3xl border border-white/10 bg-white/10 p-4 backdrop-blur">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold">Líderes de equipo</h3>
            <p className="text-xs opacity-70">
              Cada líder cobra su porcentaje sobre la misma base que el
              vendedor.
            </p>
          </div>
          <button
            onClick={() =>
              setRows((r) => [...r, { beneficiary_user_id: 0, percent: "" }])
            }
            disabled={!hasOwner}
            className="rounded-full bg-sky-100 px-4 py-2 text-sky-950 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-white/10 dark:text-white"
          >
            Agregar Lider de equipo
          </button>
        </div>

        <div className="mt-4 overflow-x-auto rounded-3xl border border-white/10 bg-white/10 p-4 backdrop-blur">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="p-2 text-left">Usuario</th>
                <th className="p-2 text-left">%</th>
                <th className="p-2"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => (
                <tr key={idx}>
                  <td className="p-2">
                    <select
                      value={row.beneficiary_user_id}
                      onChange={(e) => {
                        const id = Number(e.target.value);
                        setRows((rs) =>
                          rs.map((r, i) =>
                            i === idx ? { ...r, beneficiary_user_id: id } : r,
                          ),
                        );
                      }}
                      disabled={!hasOwner}
                      className="w-full rounded-2xl bg-white/10 p-2 disabled:cursor-not-allowed disabled:opacity-60 dark:text-white"
                    >
                      <option value={0}>Seleccionar...</option>
                      {availableBeneficiaries.map((u) => (
                        <option key={u.id_user} value={u.id_user}>
                          {u.first_name} {u.last_name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="p-2">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={0.01}
                      inputMode="decimal"
                      value={row.percent}
                      onChange={(e) => {
                        const v = e.target.value;
                        setRows((rs) =>
                          rs.map((r, i) =>
                            i === idx ? { ...r, percent: v } : r,
                          ),
                        );
                      }}
                      disabled={!hasOwner}
                      className="w-full rounded-2xl bg-white/10 p-2 disabled:cursor-not-allowed disabled:opacity-60 dark:text-white"
                    />
                  </td>
                  <td className="p-2 text-right">
                    <button
                      onClick={() =>
                        setRows((rs) => rs.filter((_, i) => i !== idx))
                      }
                      disabled={!hasOwner}
                      className="rounded-full bg-red-600 p-2 text-red-100 disabled:cursor-not-allowed disabled:opacity-60"
                      aria-label="Eliminar Lider de equipo"
                      title="Eliminar Lider de equipo"
                    >
                      <TrashIcon className="size-4" />
                    </button>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={3} className="p-4 text-center opacity-70">
                    Sin lider de equipo cargados.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-white/10 bg-white/10 p-3">
            <div className="flex items-center gap-2 text-xs opacity-70">
              <span className="inline-flex size-2 rounded-full bg-amber-400" />
              Vendedor
            </div>
            <div className="text-lg font-semibold">
              {ownerPctValue.toFixed(2)}%
            </div>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/10 p-3">
            <div className="flex items-center gap-2 text-xs opacity-70">
              <span className="inline-flex size-2 rounded-full bg-sky-400" />
              Líderes de equipo
            </div>
            <div className="text-lg font-semibold">{sumShares.toFixed(2)}%</div>
          </div>
        </div>

        <div className="mt-4 space-y-2">
          <div className="flex items-center justify-between text-xs opacity-70">
            <span>Total asignado</span>
            <span>{totalAssigned.toFixed(2)}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className={`h-full ${
                overLimit
                  ? "bg-red-500"
                  : totalAssigned >= 100
                    ? "bg-emerald-500"
                    : "bg-sky-400"
              }`}
              style={{ width: `${totalAssignedClamped}%` }}
            />
          </div>
          {overLimit && (
            <p className="text-xs text-red-600">
              Exceso de {overage.toFixed(2)}%. Ajustá los porcentajes para poder
              guardar.
            </p>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {editingRuleId && (
            <button
              onClick={() => populateForm(activeVersion)}
              disabled={saving}
              className="rounded-full bg-white/10 px-6 py-2 dark:text-white"
            >
              Cancelar edición
            </button>
          )}
          <div className="ml-auto" />
          <button
            onClick={saveRule}
            disabled={saving || !canSave}
            className="rounded-full bg-sky-100 px-6 py-2 text-sky-950 disabled:opacity-60 dark:bg-white/10 dark:text-white"
          >
            {saving ? (
              <Spinner />
            ) : editingRuleId ? (
              "Actualizar versión"
            ) : (
              "Guardar nueva versión"
            )}
          </button>
        </div>
      </div>

      <div className="space-y-3 rounded-3xl border border-white/10 bg-white/10 p-4 backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold">Historial</h3>
          {hasOwner && owner && (
            <span className="text-xs opacity-70">
              Usuario: {owner.first_name} {owner.last_name}
            </span>
          )}
        </div>
        <div className="overflow-x-auto rounded-3xl border border-white/10 bg-white/10 p-4 backdrop-blur">
          {loadingHistory ? (
            <div className="flex h-[120px] items-center justify-center">
              <Spinner />
            </div>
          ) : !hasOwner ? (
            <p className="p-2 text-center opacity-70">
              Selecciona un usuario para ver su historial.
            </p>
          ) : history.length === 0 ? (
            <p className="p-2 text-center opacity-70">
              Sin versiones anteriores.
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="p-2 text-left">Vigente desde</th>
                  <th className="p-2 text-left">Base de comisión</th>
                  <th className="p-2 text-left">% del vendedor</th>
                  <th className="p-2 text-left">Líderes de equipo</th>
                  <th className="p-2"></th>
                </tr>
              </thead>
              <tbody>
                {history.map((rs) => {
                  const isActive = rs === activeVersion;
                  const validLabel =
                    fmtDateISOtoYMD(rs.valid_from) || "Inmediato";
                  return (
                    <tr
                      key={rs.id_rule_set}
                      className={`border-t border-white/10 ${
                        isActive ? "bg-white/5" : ""
                      }`}
                    >
                      <td className="p-2">
                        <div className="flex items-center gap-2">
                          <span>{validLabel}</span>
                          {isActive && (
                            <span className="rounded-full border border-emerald-200/40 bg-emerald-100/20 px-2 py-0.5 text-[10px] text-emerald-900 dark:text-emerald-100">
                              Actual
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-2">
                        {COMMISSION_BASIS_LABELS[rs.basis ?? "PROFIT"]}
                      </td>
                      <td className="p-2">{Number(rs.own_pct).toFixed(2)}%</td>
                      <td className="p-2">
                        {rs.shares.length === 0 ? (
                          <span className="opacity-70">-</span>
                        ) : (
                          <ul className="list-disc pl-5">
                            {rs.shares.map((s, i) => {
                              const u = users.find(
                                (uu) => uu.id_user === s.beneficiary_user_id,
                              );
                              return (
                                <li key={`${rs.id_rule_set}-${i}`}>
                                  {u
                                    ? `${u.first_name} ${u.last_name} (${Number(s.percent).toFixed(2)}%)`
                                    : `N° ${s.beneficiary_user_id} (${Number(s.percent).toFixed(2)}%)`}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </td>
                      <td className="p-2 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => startEditVersion(rs)}
                            disabled={saving}
                            className="rounded-full bg-sky-100 px-3 py-2 text-sky-950 dark:bg-white/10 dark:text-white"
                          >
                            Editar
                          </button>
                          <button
                            onClick={() => deleteVersion(rs.id_rule_set)}
                            disabled={saving}
                            className="rounded-full bg-red-600 p-2 text-red-100"
                            aria-label="Eliminar version"
                            title="Eliminar version"
                          >
                            <TrashIcon className="size-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
