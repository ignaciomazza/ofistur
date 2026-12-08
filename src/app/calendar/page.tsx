// src/app/calendar/page.tsx
"use client";
import React, { useState, useEffect, useRef, useMemo } from "react";
import OperationOriginSelect from "@/components/finance/OperationOriginSelect";
import type { OperationOrigin } from "@/lib/operationOrigin";
import FullCalendar from "@fullcalendar/react";
import type {
  DayCellContentArg,
  EventClickArg,
  EventContentArg,
  EventMountArg,
} from "@fullcalendar/core";
import dayGridPlugin from "@fullcalendar/daygrid";
import interactionPlugin from "@fullcalendar/interaction";
import esLocale from "@fullcalendar/core/locales/es";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import Spinner from "@/components/Spinner";
import ProtectedRoute from "@/components/ProtectedRoute";
import { authFetch } from "@/utils/authFetch";
import {
  addDaysToDateKey,
  formatDateInBuenosAires,
  formatDateOnlyInBuenosAires,
  todayDateKeyInBuenosAires,
} from "@/lib/buenosAiresDate";
import DayDetailPanel from "./DayDetailPanel";
import {
  formatEventAmount,
  getDepartureGridEvents,
  getEventKind,
  getEventLink,
  getEventsForDay,
  getTripActivityByDay,
  normalizeCalendarEvent,
  type CalendarEvent,
} from "./dayEvents";
import {
  canAccessBookingComponent,
  canAccessFinanceSection,
  canManageResourceSection,
  normalizeBookingComponentRules,
  normalizeFinanceSectionRules,
  type FinanceSectionKey,
  normalizeRole,
  resolveCalendarDataScope,
  normalizeResourceSectionRules,
  type ResourceSectionAccessRule,
} from "@/utils/permissions";

type ClientStatus = "Todas" | "Pendiente" | "Pago" | "Facturado";
type ViewOption = "dayGridMonth" | "dayGridWeek" | "dayGridDay";
type NoteMode = "create" | "view" | "edit";
type CalendarContext =
  | "trips"
  | "birthdays"
  | "notes"
  | "payment_plans"
  | "operator_dues";
type OperationsMode = "bookings" | "services";
type FinanceStatus = "PENDIENTE" | "VENCIDA" | "PAGADA" | "CANCELADA";
type DetailMode = "name" | "detail";
type CalendarScopeMode = "all" | "team" | "own";

interface User {
  id_user: number;
  first_name: string;
  last_name: string;
  role: string;
  id_agency: number;
}

interface NoteModalData {
  open: boolean;
  mode: NoteMode;
  id?: number;
  date: string;
  title: string;
  content: string;
  creator: string;
}

type DaySelection = {
  day: {
    date: string;
    control: HTMLElement | null;
    presentation: "inline" | "interactive";
    focusRequest: object | null;
  };
  trip?: { id: string; query: string | null };
};

const EMPTY_EVENTS: CalendarEvent[] = [];
const TRIP_OVERVIEW_VIEWS = {
  dayGridMonth: { dayMaxEventRows: 3 },
  dayGridWeek: { dayMaxEventRows: 3 },
};
const ONGOING_TRIP_DOT = "size-1.5 rounded-full bg-sky-700/75 dark:bg-sky-300/80";

function isTripOverview(context: CalendarContext, view: string) {
  return (
    context === "trips" && (view === "dayGridMonth" || view === "dayGridWeek")
  );
}

function formatWeekTitle(start: string, end: string) {
  const lastDay = addDaysToDateKey(end, -1);
  const formatter = new Intl.DateTimeFormat("es-AR", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  return formatter.formatRange(new Date(start), new Date(lastDay ?? start));
}

function getCalendarNow() {
  const now = new Date();
  const date = todayDateKeyInBuenosAires(now);
  const time = formatDateInBuenosAires(now, {
    timeStyle: "medium",
    hourCycle: "h23",
  });
  // The day grid reads wall-clock values in its named timezone.
  return `${date}T${time}`;
}

export default function CalendarPage() {
  const { token, role } = useAuth();
  const router = useRouter();
  const calendarRef = useRef<FullCalendar>(null);
  const calendarGridRef = useRef<HTMLDivElement>(null);
  const previousPeriodRef = useRef<HTMLButtonElement>(null);
  const noteDialogRef = useRef<HTMLDialogElement>(null);
  const initialDayOpened = useRef(false);
  const [daySelection, setDaySelection] = useState<DaySelection | null>(null);
  const selectedDate = daySelection?.day.date ?? null;
  const [calendarTitle, setCalendarTitle] = useState("");
  const [calendarYear, setCalendarYear] = useState("");
  const [visibleRange, setVisibleRange] = useState<{
    start: string;
    end: string;
  } | null>(null);

  const [profile, setProfile] = useState<User | null>(null);
  const [vendors, setVendors] = useState<User[]>([]);
  const [vendorInput, setVendorInput] = useState("");
  const [selectedVendor, setSelectedVendor] = useState(0);
  const [selectedClientStatus, setSelectedClientStatus] =
    useState<ClientStatus>("Todas");
  const [travelDateRange, setTravelDateRange] = useState<{
    from: string;
    to: string;
  }>({
    from: "",
    to: "",
  });
  const [notesDateRange, setNotesDateRange] = useState<{
    from: string;
    to: string;
  }>({
    from: "",
    to: "",
  });
  const [birthdayDateRange, setBirthdayDateRange] = useState<{
    from: string;
    to: string;
  }>({
    from: "",
    to: "",
  });
  const [dueDateRange, setDueDateRange] = useState<{
    from: string;
    to: string;
  }>({
    from: "",
    to: "",
  });
  const [calendarContext, setCalendarContext] =
    useState<CalendarContext>("trips");
  const [origin, setOrigin] = useState<OperationOrigin>("standard");
  const [operationsMode, setOperationsMode] =
    useState<OperationsMode>("bookings");
  const [selectedFinanceStatuses, setSelectedFinanceStatuses] = useState<
    FinanceStatus[]
  >(["PENDIENTE", "VENCIDA"]);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [currentView, setCurrentView] = useState<ViewOption>("dayGridMonth");
  const [detailMode, setDetailMode] = useState<DetailMode>("name");

  const [eventsResult, setEventsResult] = useState<{
    query: string;
    events: CalendarEvent[];
    failed?: boolean;
  } | null>(null);
  const [profileFailed, setProfileFailed] = useState(false);
  const [eventsRevision, setEventsRevision] = useState(0);
  const [financeSections, setFinanceSections] = useState<FinanceSectionKey[]>(
    [],
  );
  const [operatorPaymentsGranted, setOperatorPaymentsGranted] = useState(false);
  const [loadingNote, setLoadingNote] = useState(false);
  const [resourceRule, setResourceRule] =
    useState<ResourceSectionAccessRule | null>(null);
  const [resourceHasCustomRule, setResourceHasCustomRule] = useState(false);

  const [noteModal, setNoteModal] = useState<NoteModalData>({
    open: false,
    mode: "create",
    date: "",
    title: "",
    content: "",
    creator: "",
  });

  const [form, setForm] = useState<{ title: string; content: string }>({
    title: "",
    content: "",
  });

  const clientStatusOptions: ClientStatus[] = [
    "Todas",
    "Pendiente",
    "Pago",
    "Facturado",
  ];
  const financeStatusOptions: FinanceStatus[] = [
    "PENDIENTE",
    "VENCIDA",
    "PAGADA",
    "CANCELADA",
  ];
  const effectiveRole = useMemo(
    () => role ?? profile?.role ?? null,
    [profile?.role, role],
  );

  const canManageCalendarNotes = useMemo(
    () =>
      canManageResourceSection(
        effectiveRole,
        resourceRule?.sections ?? [],
        "calendar",
        resourceHasCustomRule,
      ),
    [effectiveRole, resourceHasCustomRule, resourceRule],
  );

  const calendarScopeMode = useMemo<CalendarScopeMode>(
    () => resolveCalendarDataScope(effectiveRole),
    [effectiveRole],
  );

  const availableContexts = useMemo(
    () => [
      { value: "trips" as const, label: "Viajes" },
      { value: "birthdays" as const, label: "Cumple pax" },
      { value: "notes" as const, label: "Notas" },
      { value: "payment_plans" as const, label: "Planes pago" },
      { value: "operator_dues" as const, label: "Venc. operador" },
    ],
    [],
  );

  const calendarContextLabel = useMemo(() => {
    const match = availableContexts.find(
      (item) => item.value === calendarContext,
    );
    return match?.label ?? "Viajes";
  }, [availableContexts, calendarContext]);

  const activeRangeLabel = useMemo(() => {
    if (calendarContext === "trips") return "Rango fechas de viaje";
    if (calendarContext === "birthdays") return "Rango cumpleaños";
    if (calendarContext === "notes") return "Rango de notas";
    return "Rango vencimientos";
  }, [calendarContext]);

  const canShowFinanceStatusFilter =
    calendarContext === "payment_plans" || calendarContext === "operator_dues";

  const canShowPaxStatusFilter = calendarContext === "trips";

  const canShowTripsMode = calendarContext === "trips";

  const canShowNotesInfo = calendarContext === "notes";

  const canShowVendorFilter = calendarScopeMode !== "own";

  const activeDateRange = useMemo(() => {
    if (calendarContext === "trips") return travelDateRange;
    if (calendarContext === "birthdays") return birthdayDateRange;
    if (calendarContext === "notes") return notesDateRange;
    return dueDateRange;
  }, [
    birthdayDateRange,
    calendarContext,
    dueDateRange,
    notesDateRange,
    travelDateRange,
  ]);

  const setActiveDateRange = (field: "from" | "to", value: string) => {
    if (calendarContext === "trips") {
      setTravelDateRange((prev) => ({ ...prev, [field]: value }));
      return;
    }
    if (calendarContext === "birthdays") {
      setBirthdayDateRange((prev) => ({ ...prev, [field]: value }));
      return;
    }
    if (calendarContext === "notes") {
      setNotesDateRange((prev) => ({ ...prev, [field]: value }));
      return;
    }
    setDueDateRange((prev) => ({ ...prev, [field]: value }));
  };

  // Perfil + vendors + teams
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    setProfileFailed(false);

    (async () => {
      try {
        const rProfile = await authFetch(
          "/api/user/profile",
          { cache: "no-store", signal: controller.signal },
          token,
        );
        if (!rProfile.ok) throw new Error("Error al obtener perfil");
        const p = (await rProfile.json()) as User;
        if (controller.signal.aborted) return;
        setProfile(p);

        const rUsers = await authFetch(
          `/api/users?agencyId=${p.id_agency}`,
          { cache: "no-store", signal: controller.signal },
          token,
        );
        if (!rUsers.ok) throw new Error("Error al obtener vendedores");
        const users = (await rUsers.json()) as User[];
        let nextVendors = users;
        const profileRole = normalizeRole(p.role);

        if (profileRole === "lider") {
          const rTeams = await authFetch(
            `/api/teams?agencyId=${p.id_agency}`,
            { cache: "no-store", signal: controller.signal },
            token,
          );
          if (rTeams.ok) {
            const teams = (await rTeams.json()) as Array<{
              user_teams?: Array<{ user?: User | null }>;
            }>;
            const teamUsers = teams.flatMap((team) =>
              (team.user_teams ?? [])
                .map((item) => item.user)
                .filter((user): user is User => Boolean(user?.id_user)),
            );
            const merged = new Map<number, User>();
            [...users, ...teamUsers].forEach((user) => {
              merged.set(user.id_user, user);
            });
            nextVendors = Array.from(merged.values());
          }
        }

        if (!controller.signal.aborted) setVendors(nextVendors);
      } catch (e) {
        if (controller.signal.aborted) return;
        console.error(e);
        setProfileFailed(true);
      }
    })();
    return () => controller.abort();
  }, [token]);

  useEffect(() => {
    if (!token) return;
    let alive = true;

    (async () => {
      try {
        const res = await authFetch(
          "/api/resources/config",
          { cache: "no-store" },
          token,
        );
        if (!res.ok) {
          if (alive) {
            setResourceRule(null);
            setResourceHasCustomRule(false);
          }
          return;
        }
        const payload = (await res.json()) as {
          rules?: unknown;
          has_custom_rule?: boolean;
        };
        const parsed = normalizeResourceSectionRules(payload?.rules);
        if (!alive) return;
        setResourceRule(parsed[0] ?? null);
        setResourceHasCustomRule(
          typeof payload?.has_custom_rule === "boolean"
            ? payload.has_custom_rule
            : parsed.length > 0,
        );
      } catch {
        if (!alive) return;
        setResourceRule(null);
        setResourceHasCustomRule(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [token]);

  // Vendedores permitidos según rol
  const allowedVendors = useMemo(() => {
    if (!profile) return [];
    if (calendarScopeMode === "own") {
      return vendors.filter((u) => u.id_user === profile.id_user);
    }
    if (calendarScopeMode === "team") {
      const merged = new Map<number, User>();
      vendors.forEach((vendor) => {
        merged.set(vendor.id_user, vendor);
      });
      if (!merged.has(profile.id_user)) {
        merged.set(profile.id_user, profile);
      }
      return Array.from(merged.values());
    }
    return vendors;
  }, [calendarScopeMode, profile, vendors]);

  // Autocompletar -> id de vendedor
  useEffect(() => {
    const match = allowedVendors.find(
      (u) => `${u.first_name} ${u.last_name}` === vendorInput,
    );
    if (match) {
      setSelectedVendor(match.id_user);
      return;
    }
    if (profile && calendarScopeMode === "own") {
      setSelectedVendor(profile.id_user);
      return;
    }
    setSelectedVendor(0);
  }, [vendorInput, allowedVendors, profile, calendarScopeMode]);

  useEffect(() => {
    if (!profile) return;
    const ownLabel = `${profile.first_name} ${profile.last_name}`;
    if (calendarScopeMode === "own") {
      setSelectedVendor(profile.id_user);
      setVendorInput(ownLabel);
      return;
    }
  }, [calendarScopeMode, profile, vendorInput]);

  const eventsQuery = (() => {
    if (!profile) return null;
    const qs = new URLSearchParams();
    qs.set("origin", origin);
    if (calendarScopeMode === "own") {
      qs.append("userId", String(profile.id_user));
    } else if (selectedVendor) {
      qs.append("userId", String(selectedVendor));
    }

    if (
      calendarContext === "payment_plans" ||
      calendarContext === "operator_dues"
    ) {
      qs.append("context", "finance");
      if (calendarContext === "payment_plans") {
        qs.append("financeKinds", "client_payments");
      } else {
        qs.append("financeKinds", "operator_dues");
      }
      if (dueDateRange.from) qs.append("dueFrom", dueDateRange.from);
      if (dueDateRange.to) qs.append("dueTo", dueDateRange.to);
      qs.append("financeStatuses", selectedFinanceStatuses.join(","));
    } else if (calendarContext === "trips") {
      qs.append("context", "operations");
      qs.append("operationsKinds", "trips");
      if (selectedClientStatus !== "Todas") {
        qs.append("clientStatus", selectedClientStatus);
      }
      if (travelDateRange.from) qs.append("from", travelDateRange.from);
      if (travelDateRange.to) qs.append("to", travelDateRange.to);
      if (operationsMode === "services") qs.append("mode", "services");
    } else if (calendarContext === "birthdays") {
      qs.append("context", "operations");
      qs.append("operationsKinds", "birthdays");
      if (birthdayDateRange.from) qs.append("from", birthdayDateRange.from);
      if (birthdayDateRange.to) qs.append("to", birthdayDateRange.to);
    } else {
      qs.append("context", "operations");
      qs.append("operationsKinds", "notes");
      if (notesDateRange.from) qs.append("from", notesDateRange.from);
      if (notesDateRange.to) qs.append("to", notesDateRange.to);
    }

    return qs.toString();
  })();

  useEffect(() => {
    if (!token || eventsQuery === null) return;
    const controller = new AbortController();
    authFetch(
      `/api/calendar?${eventsQuery}`,
      { cache: "no-store", signal: controller.signal },
      token,
    )
      .then(async (response) => {
        if (!response.ok)
          throw new Error("Error al cargar eventos del calendario");
        const payload = await response.json();
        if (!Array.isArray(payload))
          throw new Error("Respuesta inválida del calendario");

        const events = payload
          .map(normalizeCalendarEvent)
          .filter((event): event is CalendarEvent => event !== null);
        if (!controller.signal.aborted)
          setEventsResult({ query: eventsQuery, events });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        console.error(error);
        setEventsResult({
          query: eventsQuery,
          events: EMPTY_EVENTS,
          failed: true,
        });
      });

    return () => controller.abort();
  }, [eventsQuery, eventsRevision, token]);

  const currentEventsResult =
    eventsResult?.query === eventsQuery ? eventsResult : null;
  const events = currentEventsResult?.events ?? EMPTY_EVENTS;
  const eventsFailed =
    currentEventsResult?.failed ?? (!profile && profileFailed);
  const loadingEvents = !currentEventsResult && !eventsFailed;
  const showTripDepartures = isTripOverview(calendarContext, currentView);
  const expandWeekGrid =
    showTripDepartures && currentView === "dayGridWeek" && selectedDate !== null;
  const weekTitle = useMemo(
    () =>
      currentView === "dayGridWeek" && showTripDepartures && visibleRange
        ? formatWeekTitle(visibleRange.start, visibleRange.end)
        : null,
    [currentView, showTripDepartures, visibleRange],
  );
  const gridEvents = useMemo(
    () => (showTripDepartures ? getDepartureGridEvents(events) : events),
    [events, showTripDepartures],
  );
  const tripActivity = useMemo(
    () =>
      showTripDepartures && visibleRange
        ? getTripActivityByDay(events, visibleRange.start, visibleRange.end)
        : null,
    [events, showTripDepartures, visibleRange],
  );
  const dayEvents = useMemo(
    () => (selectedDate ? getEventsForDay(events, selectedDate) : EMPTY_EVENTS),
    [events, selectedDate],
  );
  const selectedTrip = daySelection?.trip;
  const selectedEventId =
    selectedTrip?.query === eventsQuery ? selectedTrip.id : undefined;

  useEffect(() => {
    setDaySelection((selection) =>
      selection?.trip && selection.trip.query !== eventsQuery
        ? { day: selection.day }
        : selection,
    );
  }, [eventsQuery]);

  const canOpenPaymentPlans = canAccessFinanceSection(
    effectiveRole,
    financeSections,
    "payment_plans",
  );
  const canOpenOperatorPayments =
    operatorPaymentsGranted ||
    canAccessFinanceSection(
      effectiveRole,
      financeSections,
      "operator_payments",
    ) ||
    canAccessBookingComponent(effectiveRole, [], "operator_payments");
  const needsFinanceRules =
    !!selectedDate &&
    ((calendarContext === "payment_plans" &&
      !canAccessFinanceSection(effectiveRole, [], "payment_plans")) ||
      (calendarContext === "operator_dues" &&
        !canAccessFinanceSection(effectiveRole, [], "operator_payments")));
  const needsOperatorRules =
    needsFinanceRules && calendarContext === "operator_dues";

  useEffect(() => {
    if (!token || !needsFinanceRules) return;
    const controller = new AbortController();
    const options = { cache: "no-store", signal: controller.signal } as const;

    void authFetch("/api/finance/section-access", options, token)
      .then(async (response) => (response.ok ? await response.json() : null))
      .then((data) => {
        if (!controller.signal.aborted) {
          setFinanceSections(
            normalizeFinanceSectionRules(data?.rules)[0]?.sections ?? [],
          );
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setFinanceSections([]);
      });

    if (needsOperatorRules) {
      void authFetch("/api/bookings/permissions", options, token)
        .then(async (response) => (response.ok ? await response.json() : null))
        .then((data) => {
          if (!controller.signal.aborted) {
            const sections = normalizeBookingComponentRules(data?.rules)[0]
              ?.components;
            setOperatorPaymentsGranted(
              sections?.includes("operator_payments") ?? false,
            );
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setOperatorPaymentsGranted(false);
        });
    }

    return () => controller.abort();
  }, [needsFinanceRules, needsOperatorRules, token]);

  const handleViewChange = (view: ViewOption) => {
    calendarRef.current?.getApi().changeView(view, selectedDate ?? undefined);
    setCurrentView(view);
  };

  const handleEventDidMount = ({ event, el }: EventMountArg) => {
    const kind = getEventKind(event);
    const props = event.extendedProps as CalendarEvent["extendedProps"];
    const amountLabel = formatEventAmount(props);
    const tooltip =
      kind === "note"
        ? `Nota: ${event.title}`
        : kind === "birthday"
          ? [
              event.title,
              props?.turningAge != null && `Cumple ${props.turningAge}`,
              props?.birthDate &&
                `Nac. ${formatDateInBuenosAires(props.birthDate, {
                  day: "2-digit",
                  month: "2-digit",
                })}`,
            ]
              .filter(Boolean)
              .join(" · ")
          : kind === "service"
            ? [
                event.title,
                props?.serviceType && `Servicio: ${props.serviceType}`,
                props?.destination && `Destino: ${props.destination}`,
                props?.description && `Detalle: ${props.description}`,
                props?.reference && `Ref: ${props.reference}`,
              ]
                .filter(Boolean)
                .join(" · ")
            : kind === "client_payment"
              ? [
                  event.title,
                  props?.paymentPublicId != null &&
                    `Cuota ${props.paymentPublicId}`,
                  amountLabel,
                  props?.status && `Estado: ${props.status}`,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : kind === "operator_due"
                ? [
                    event.title,
                    props?.operatorDuePublicId != null &&
                      `Venc. ${props.operatorDuePublicId}`,
                    props?.details && `Concepto: ${props.details}`,
                    amountLabel,
                    props?.status && `Estado: ${props.status}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : [
                    event.title,
                    props?.details && `Detalle: ${props.details}`,
                    props?.paxCount != null && `Pax: ${props.paxCount}`,
                    props?.servicesCount != null &&
                      `Servicios: ${props.servicesCount}`,
                  ]
                    .filter(Boolean)
                    .join(" · ");
    el.setAttribute("title", tooltip);
    el.style.cursor = "pointer";
    if (
      calendarContext === "trips" &&
      (kind === "booking" || kind === "service")
    ) {
      const label =
        props?.origin === "groups"
          ? "del grupal"
          : kind === "service"
            ? "del servicio"
            : "de la reserva";
      el.setAttribute("role", "button");
      el.setAttribute("aria-haspopup", "dialog");
      el.setAttribute("aria-label", `Ver detalle ${label} ${event.title}`);
      el.dataset.calendarTripId = event.id;
    }
  };

  const openNote = (
    event: Pick<CalendarEvent, "id" | "title" | "extendedProps">,
    date: string,
  ) => {
    const id = Number(event.id.slice(2));
    setNoteModal({
      open: true,
      mode: "view",
      id,
      date,
      title: event.title,
      content: event.extendedProps?.content ?? "",
      creator: event.extendedProps?.creator ?? "",
    });
  };

  const handleEventClick = ({ event, el, jsEvent }: EventClickArg) => {
    const kind = getEventKind(event);
    if (kind === "note") {
      openNote(event, event.startStr);
      return;
    }
    if (
      calendarContext === "trips" &&
      (kind === "booking" || kind === "service")
    ) {
      jsEvent.preventDefault();
      const date = el.closest<HTMLElement>(".fc-daygrid-day[data-date]")
        ?.dataset.date;
      if (date) openDay(date, el, { id: event.id, query: eventsQuery });
      return;
    }
    const link = getEventLink(event);
    if (link) router.push(link.href);
  };

  const openNewNote = () => {
    if (!selectedDate || calendarContext !== "notes" || !canManageCalendarNotes)
      return;
    setForm({ title: "", content: "" });
    setNoteModal({
      open: true,
      mode: "create",
      date: selectedDate,
      title: "",
      content: "",
      creator: "",
    });
  };

  const dayControl = (date: string) => {
    const grid = calendarGridRef.current;
    return (
      grid?.querySelector<HTMLElement>(
        `.fc-daygrid-day[data-date="${date}"] .fc-daygrid-day-number[data-navlink]`,
      ) ??
      grid?.querySelector<HTMLElement>(
        `.fc-col-header-cell[data-date="${date}"] a[data-navlink]`,
      )
    );
  };

  const openDay = (
    date: string,
    control: HTMLElement | null = null,
    trip?: DaySelection["trip"],
  ) => {
    setDaySelection({
      day: { date, control, presentation: "interactive", focusRequest: {} },
      trip,
    });
  };

  const movePanelDay = (offset: -1 | 1) => {
    if (!daySelection) return;
    const date = addDaysToDateKey(daySelection.day.date, offset);
    if (!date) return;

    setDaySelection({ day: { ...daySelection.day, date } });
    const calendar = calendarRef.current?.getApi();
    if (!calendar) return;

    const first = calendar.view.currentStart.toISOString().slice(0, 10);
    const end = calendar.view.currentEnd.toISOString().slice(0, 10);
    if (date < first || date >= end) calendar.gotoDate(date);
  };

  const openDayOverflow = (
    event:
      | React.MouseEvent<HTMLDivElement>
      | React.KeyboardEvent<HTMLDivElement>,
  ) => {
    if (
      !(event.target instanceof HTMLElement) ||
      ("key" in event && event.key !== "Enter" && event.key !== " ")
    )
      return;

    const control = event.target.closest<HTMLElement>(".fc-daygrid-more-link");
    const date = control?.closest<HTMLElement>(".fc-daygrid-day")?.dataset.date;
    if (!control || !date) return;

    // Open our detail dialog in place of FullCalendar's default popover.
    event.preventDefault();
    event.stopPropagation();
    openDay(date, control);
  };

  const closeDay = () => {
    if (!daySelection) return;
    const { day, trip } = daySelection;
    setDaySelection(null);
    // The mobile dialog makes the calendar inert until it unmounts.
    requestAnimationFrame(() => {
      let control = day.control?.isConnected
        ? day.control
        : trip &&
          calendarGridRef.current?.querySelector<HTMLElement>(
            `.fc-daygrid-day[data-date="${day.date}"] [data-calendar-trip-id="${CSS.escape(trip.id)}"]`,
          );
      control?.focus({ preventScroll: true });
      if (!control || document.activeElement !== control) {
        control = dayControl(day.date) ?? previousPeriodRef.current;
        control?.focus({ preventScroll: true });
      }
      control?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  };

  const moveBetweenDays = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      !(event.target instanceof HTMLElement) ||
      !event.target.matches(".fc-daygrid-day-number[data-navlink]")
    )
      return;
    const offsets: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    const offset = offsets[event.key];
    const date =
      event.target.closest<HTMLElement>(".fc-daygrid-day")?.dataset.date;
    if (!offset || !date) return;
    const nextDate = addDaysToDateKey(date, offset);
    const nextControl = nextDate ? dayControl(nextDate) : null;
    if (!nextControl) return;
    event.preventDefault();
    nextControl.focus();
  };

  const renderDayCell = (arg: DayCellContentArg) => {
    // FullCalendar exposes the date marker in UTC with its configured named timezone.
    const key = arg.date.toISOString().slice(0, 10);
    const dateLabel = formatDateInBuenosAires(key, { dateStyle: "full" });
    const dayNumber =
      arg.dayNumberText.replace(/[^\d]/g, "") || arg.date.getUTCDate();
    const overview = isTripOverview(calendarContext, arg.view.type);
    const { departures = 0, ongoing = 0 } =
      (overview && tripActivity?.get(key)) || {};
    const departureLabel = operationsMode === "services" ? "inicio" : "salida";
    const selected = selectedDate === key;
    const dayStyle = overview
      ? "underline-offset-4 group-hover/day:underline"
      : "hover:bg-sky-100 dark:hover:bg-white/15";

    return (
      <>
        <span
          ref={(label) => {
            const control = label?.closest(".fc-daygrid-day-number[data-navlink]");
            control
              ?.closest(".fc-daygrid-day")
              ?.setAttribute("aria-selected", String(selected));
            if (arg.isToday) control?.setAttribute("aria-current", "date");
            else control?.removeAttribute("aria-current");
          }}
          className="sr-only"
        >
          Ver detalle del {dateLabel}
          {departures > 0 &&
            `. ${departures} ${departureLabel}${departures === 1 ? "" : "s"}`}
          {ongoing > 0 && `. ${ongoing} en curso`}
          {selected && ". Día seleccionado"}
        </span>
        <span
          aria-hidden="true"
          className={`relative flex min-w-7 items-center justify-center rounded-full px-0.5 text-xs font-semibold text-sky-950 dark:text-white sm:min-h-8 sm:min-w-8 sm:text-sm ${overview ? "min-h-8" : "min-h-7"} ${selected ? "" : dayStyle}`}
        >
          <span className="calendar-day-numeral flex size-6 shrink-0 items-center justify-center rounded-full leading-none">
            {dayNumber}
          </span>
          {ongoing > 0 && (
            <span
              data-calendar-ongoing
              className={`pointer-events-none absolute left-1/2 top-1/2 -ml-5 -translate-y-1/2 ${ONGOING_TRIP_DOT}`}
            />
          )}
        </span>
      </>
    );
  };

  useEffect(() => {
    const dialog = noteDialogRef.current;
    if (!noteModal.open || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [noteModal.open]);

  useEffect(() => {
    if (noteModal.open && noteModal.mode === "edit") {
      noteDialogRef.current?.querySelector("input")?.focus();
    }
  }, [noteModal.open, noteModal.mode]);

  // Crear nota
  const submitNote = async () => {
    if (!canManageCalendarNotes) {
      alert("No tenés permisos para crear notas.");
      return;
    }
    if (!form.title.trim()) {
      alert("El título es obligatorio");
      return;
    }

    setLoadingNote(true);
    try {
      const res = await authFetch(
        "/api/calendar/notes",
        {
          method: "POST",
          body: JSON.stringify({
            title: form.title.trim(),
            content: form.content.trim(),
            date: noteModal.date,
          }),
        },
        token,
      );

      if (!res.ok) {
        const error = await res.json();
        alert(error.error || "Error al crear la nota");
        return;
      }

      setEventsRevision((revision) => revision + 1);
      setNoteModal((m) => ({ ...m, open: false }));
      setForm({ title: "", content: "" });
    } catch {
      alert("Ocurrió un error al crear la nota");
    } finally {
      setLoadingNote(false);
    }
  };

  // Eliminar nota
  const deleteNote = async (id: number) => {
    if (!canManageCalendarNotes) {
      alert("No tenés permisos para eliminar notas.");
      return;
    }
    if (!confirm("¿Seguro que querés eliminar esta nota?")) return;

    setLoadingNote(true);
    try {
      const res = await authFetch(
        `/api/calendar/${id}`,
        { method: "DELETE" },
        token,
      );

      if (res.status === 204) {
        setEventsRevision((revision) => revision + 1);
        setNoteModal((m) => ({ ...m, open: false }));
      } else {
        alert("Error al eliminar");
      }
    } catch {
      alert("Ocurrió un error al eliminar la nota");
    } finally {
      setLoadingNote(false);
    }
  };

  // Actualizar nota
  const updateNote = async () => {
    if (!canManageCalendarNotes) {
      alert("No tenés permisos para editar notas.");
      return;
    }
    if (!noteModal.id) return;

    setLoadingNote(true);
    try {
      const res = await authFetch(
        `/api/calendar/${noteModal.id}`,
        {
          method: "PUT",
          body: JSON.stringify({
            title: form.title.trim(),
            content: form.content.trim(),
          }),
        },
        token,
      );

      if (!res.ok) {
        alert("Error al actualizar");
        return;
      }

      setEventsRevision((revision) => revision + 1);
      setNoteModal((m) => ({ ...m, open: false }));
    } catch {
      alert("Ocurrió un error al actualizar la nota");
    } finally {
      setLoadingNote(false);
    }
  };

  const onEditClick = () => {
    if (!canManageCalendarNotes) return;
    setForm({
      title: noteModal.title,
      content: noteModal.content,
    });
    setNoteModal((m) => ({ ...m, mode: "edit" }));
  };

  const formatShortDate = (value?: string | Date | null) => {
    const label = formatDateOnlyInBuenosAires(value, {
      day: "2-digit",
      month: "short",
      year: undefined,
    });
    return label === "-" ? null : label;
  };

  const getStatusPillClass = (status: ClientStatus, selected: boolean) => {
    if (selected) {
      if (status === "Pendiente") {
        return "bg-amber-100/70 text-amber-950 ring-1 ring-amber-200/80 dark:bg-amber-400/15 dark:text-amber-100 dark:ring-amber-300/30";
      }
      if (status === "Pago") {
        return "bg-emerald-100/70 text-emerald-950 ring-1 ring-emerald-200/80 dark:bg-emerald-400/15 dark:text-emerald-100 dark:ring-emerald-300/30";
      }
      if (status === "Facturado") {
        return "bg-sky-100/70 text-sky-950 ring-1 ring-sky-200/80 dark:bg-sky-400/15 dark:text-sky-100 dark:ring-sky-300/30";
      }
      return "bg-white/80 text-sky-950 ring-1 ring-sky-200/80 dark:bg-white/10 dark:text-white dark:ring-white/10";
    }

    if (status === "Pendiente") {
      return "bg-amber-50/70 text-amber-900/70 ring-1 ring-amber-100/80 hover:bg-amber-100/60 dark:bg-amber-400/5 dark:text-amber-100/70 dark:ring-amber-300/20 dark:hover:bg-amber-400/10";
    }
    if (status === "Pago") {
      return "bg-emerald-50/70 text-emerald-900/70 ring-1 ring-emerald-100/80 hover:bg-emerald-100/60 dark:bg-emerald-400/5 dark:text-emerald-100/70 dark:ring-emerald-300/20 dark:hover:bg-emerald-400/10";
    }
    if (status === "Facturado") {
      return "bg-sky-50/70 text-sky-900/70 ring-1 ring-sky-100/80 hover:bg-sky-100/60 dark:bg-sky-400/5 dark:text-sky-100/70 dark:ring-sky-300/20 dark:hover:bg-sky-400/10";
    }
    return "bg-white/40 text-sky-950/70 ring-1 ring-sky-100/70 hover:bg-white/60 dark:bg-white/5 dark:text-white/60 dark:ring-white/10 dark:hover:bg-white/10";
  };

  const getFinanceStatusPillClass = (
    status: FinanceStatus,
    selected: boolean,
  ) => {
    if (selected) {
      if (status === "PENDIENTE") {
        return "bg-amber-100/70 text-amber-950 ring-1 ring-amber-200/80 dark:bg-amber-400/15 dark:text-amber-100 dark:ring-amber-300/30";
      }
      if (status === "VENCIDA") {
        return "bg-red-100/70 text-red-950 ring-1 ring-red-200/80 dark:bg-red-400/15 dark:text-red-100 dark:ring-red-300/30";
      }
      if (status === "PAGADA") {
        return "bg-emerald-100/70 text-emerald-950 ring-1 ring-emerald-200/80 dark:bg-emerald-400/15 dark:text-emerald-100 dark:ring-emerald-300/30";
      }
      return "bg-zinc-100/70 text-zinc-950 ring-1 ring-zinc-200/80 dark:bg-zinc-400/15 dark:text-zinc-100 dark:ring-zinc-300/30";
    }

    if (status === "PENDIENTE") {
      return "bg-amber-50/70 text-amber-900/70 ring-1 ring-amber-100/80 hover:bg-amber-100/60 dark:bg-amber-400/5 dark:text-amber-100/70 dark:ring-amber-300/20 dark:hover:bg-amber-400/10";
    }
    if (status === "VENCIDA") {
      return "bg-red-50/70 text-red-900/70 ring-1 ring-red-100/80 hover:bg-red-100/60 dark:bg-red-400/5 dark:text-red-100/70 dark:ring-red-300/20 dark:hover:bg-red-400/10";
    }
    if (status === "PAGADA") {
      return "bg-emerald-50/70 text-emerald-900/70 ring-1 ring-emerald-100/80 hover:bg-emerald-100/60 dark:bg-emerald-400/5 dark:text-emerald-100/70 dark:ring-emerald-300/20 dark:hover:bg-emerald-400/10";
    }
    return "bg-zinc-50/70 text-zinc-900/70 ring-1 ring-zinc-100/80 hover:bg-zinc-100/60 dark:bg-zinc-400/5 dark:text-zinc-100/70 dark:ring-zinc-300/20 dark:hover:bg-zinc-400/10";
  };

  const toggleFinanceStatus = (status: FinanceStatus) => {
    setSelectedFinanceStatuses((prev) => {
      if (prev.includes(status)) {
        const next = prev.filter((item) => item !== status);
        return next.length > 0 ? next : prev;
      }
      return [...prev, status];
    });
  };

  const eventClassNames = ({ event, view }: EventContentArg) => {
    const kind = getEventKind(event);
    const compact = isTripOverview(calendarContext, view.type);
    const opensTripDetail =
      calendarContext === "trips" && (kind === "booking" || kind === "service");
    const base = [
      "rounded-2xl",
      "border",
      "shadow-sm",
      "backdrop-blur",
      ...(compact ? ["px-1", "py-0.5"] : ["px-2", "py-1", "whitespace-normal"]),
      "transition",
      ...(opensTripDetail
        ? [
            "focus-visible:outline",
            "focus-visible:outline-2",
            "focus-visible:-outline-offset-2",
            "focus-visible:outline-sky-600",
          ]
        : ["hover:scale-[1.01]"]),
    ];

    if (kind === "note") {
      return [
        ...base,
        "!bg-amber-100/70",
        "!text-sky-950",
        "border-amber-200/70",
        "dark:!bg-amber-400/10",
        "dark:!text-amber-100",
        "dark:border-amber-300/20",
      ];
    }

    if (kind === "service") {
      return [
        ...base,
        "!bg-emerald-100/70",
        "!text-sky-950",
        "border-emerald-200/70",
        "dark:!bg-emerald-400/10",
        "dark:!text-emerald-100",
        "dark:border-emerald-300/20",
      ];
    }

    if (kind === "client_payment") {
      return [
        ...base,
        "!bg-violet-100/70",
        "!text-sky-950",
        "border-violet-200/70",
        "dark:!bg-violet-400/10",
        "dark:!text-violet-100",
        "dark:border-violet-300/20",
      ];
    }

    if (kind === "operator_due") {
      return [
        ...base,
        "!bg-rose-100/70",
        "!text-sky-950",
        "border-rose-200/70",
        "dark:!bg-rose-400/10",
        "dark:!text-rose-100",
        "dark:border-rose-300/20",
      ];
    }
    if (kind === "birthday") {
      return [
        ...base,
        "!bg-pink-100/70",
        "!text-sky-950",
        "border-pink-200/70",
        "dark:!bg-pink-400/10",
        "dark:!text-pink-100",
        "dark:border-pink-300/20",
      ];
    }

    return [
      ...base,
      "!bg-sky-100/70",
      "!text-sky-950",
      "border-sky-200/80",
      "dark:!bg-sky-400/10",
      "dark:!text-sky-100",
      "dark:border-sky-300/20",
    ];
  };

  const renderEventContent = (arg: EventContentArg) => {
    const kind = getEventKind(arg.event);
    const props = arg.event.extendedProps as CalendarEvent["extendedProps"];
    const isDay = arg.view.type === "dayGridDay";
    const compact = isTripOverview(calendarContext, arg.view.type);
    const inlineDetail = compact && arg.view.type === "dayGridWeek";
    const showDetails = isDay || detailMode === "detail";
    const noteSnippet =
      props?.content && props.content.length > 80
        ? `${props.content.slice(0, 80)}…`
        : props?.content;
    const amountLabel = formatEventAmount(props);

    const secondaryLine =
      kind === "booking"
        ? props?.details
        : kind === "birthday"
          ? props?.birthDate
            ? `Nacimiento ${formatDateInBuenosAires(props.birthDate, {
                day: "2-digit",
                month: "short",
              })}`
            : undefined
          : kind === "service"
            ? [props?.serviceType, props?.destination, props?.description]
                .filter(Boolean)
                .join(" · ")
            : kind === "client_payment"
              ? [props?.serviceType, props?.description]
                  .filter(Boolean)
                  .join(" · ")
              : kind === "operator_due"
                ? [props?.details, props?.serviceType, props?.description]
                    .filter(Boolean)
                    .join(" · ")
                : noteSnippet;

    const badges: { label: string; tone: "sky" | "emerald" | "amber" }[] = [];
    if (kind === "booking") {
      if (props?.paxCount != null) {
        badges.push({ label: `Pax ${props.paxCount}`, tone: "emerald" });
      }
      if (props?.servicesCount != null) {
        badges.push({
          label: `Servicios ${props.servicesCount}`,
          tone: "sky",
        });
      }
      const returnLabel = formatShortDate(props?.returnDate);
      if (returnLabel) {
        badges.push({ label: `Regreso ${returnLabel}`, tone: "sky" });
      }
      if (props?.clientStatus) {
        badges.push({ label: props.clientStatus, tone: "amber" });
      }
    }
    if (kind === "service") {
      if (props?.reference) {
        badges.push({ label: `Ref ${props.reference}`, tone: "sky" });
      }
      const returnLabel = formatShortDate(props?.returnDate);
      if (returnLabel) {
        badges.push({ label: `Regreso ${returnLabel}`, tone: "sky" });
      }
      if (props?.clientStatus) {
        badges.push({ label: props.clientStatus, tone: "amber" });
      }
    }
    if (kind === "note" && props?.creator) {
      badges.push({ label: props.creator, tone: "sky" });
    }
    if (kind === "client_payment") {
      if (props?.paymentPublicId != null) {
        badges.push({ label: `Cuota ${props.paymentPublicId}`, tone: "sky" });
      }
      if (amountLabel) {
        badges.push({ label: amountLabel, tone: "emerald" });
      }
      if (props?.status) {
        badges.push({ label: props.status, tone: "amber" });
      }
    }
    if (kind === "operator_due") {
      if (props?.operatorDuePublicId != null) {
        badges.push({
          label: `Venc. ${props.operatorDuePublicId}`,
          tone: "sky",
        });
      }
      if (amountLabel) {
        badges.push({ label: amountLabel, tone: "emerald" });
      }
      if (props?.status) {
        badges.push({ label: props.status, tone: "amber" });
      }
    }
    if (kind === "birthday") {
      if (props?.turningAge != null) {
        badges.push({ label: `Cumple ${props.turningAge}`, tone: "amber" });
      }
      const birthLabel = formatShortDate(props?.birthDate);
      if (birthLabel) {
        badges.push({ label: `Nac. ${birthLabel}`, tone: "sky" });
      }
    }

    const icon = isDay ? (
      kind === "note" ? (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          className="size-3"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M16.862 4.487 19.5 7.125m-2.638-2.638L7.5 13.85l-1 4.15 4.15-1 9.212-9.213a2.121 2.121 0 0 0-3-3Z"
          />
        </svg>
      ) : kind === "client_payment" ? (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          className="size-3"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M3.75 8.25h16.5m-15 0 1.5-3h10.5l1.5 3m-12 0V18a1.5 1.5 0 0 0 1.5 1.5h8.25a1.5 1.5 0 0 0 1.5-1.5V8.25M9 12h6"
          />
        </svg>
      ) : kind === "operator_due" ? (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          className="size-3"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M12 6v6l3.75 2.25M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"
          />
        </svg>
      ) : kind === "service" ? (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          className="size-3"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="m14.25 6.087 1.5-1.5a2.121 2.121 0 1 1 3 3l-1.5 1.5m-3-3 3 3m-3-3-6.364 6.364a2.121 2.121 0 0 0-.621 1.5V17.5h3.55a2.12 2.12 0 0 0 1.5-.621L18 10.5m-4.5 9.75H19.5"
          />
        </svg>
      ) : kind === "birthday" ? (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          className="size-3"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M12 3v3m-4.5 1.5h9A2.25 2.25 0 0 1 18.75 9.75v2.625A2.625 2.625 0 0 1 21 15v3.75A2.25 2.25 0 0 1 18.75 21H5.25A2.25 2.25 0 0 1 3 18.75V15a2.625 2.625 0 0 1 2.25-2.625V9.75A2.25 2.25 0 0 1 7.5 7.5Zm0 6.75h9"
          />
        </svg>
      ) : (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          className="size-3"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M8 6.75h8m-8 3.5h8m-8 3.5h8M6.75 3.75h10.5A1.5 1.5 0 0 1 18.75 5.25v13.5a1.5 1.5 0 0 1-1.5 1.5H6.75a1.5 1.5 0 0 1-1.5-1.5V5.25a1.5 1.5 0 0 1 1.5-1.5Z"
          />
        </svg>
      )
    ) : detailMode === "name" ? (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        className="size-3"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M15.75 7.5a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.5 19.5a7.5 7.5 0 0 1 15 0v.75H4.5v-.75Z"
        />
      </svg>
    ) : (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        className="size-3"
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M8.25 6.75h7.5m-7.5 3.75h7.5m-7.5 3.75h4.5M5.25 3.75h10.5A2.25 2.25 0 0 1 18 6v12a2.25 2.25 0 0 1-2.25 2.25H5.25A2.25 2.25 0 0 1 3 18V6a2.25 2.25 0 0 1 2.25-2.25Z"
        />
      </svg>
    );

    return (
      <div
        className={`flex flex-col ${isDay ? "gap-1" : "gap-0.5"} text-sky-950 dark:text-sky-100`}
      >
        <div className="flex items-center gap-1">
          <span
            className={`${compact ? "hidden shrink-0 sm:flex" : "flex"} size-4 items-center justify-center rounded-full bg-white/70 text-sky-950/80 dark:bg-white/10 dark:text-white/80`}
          >
            {icon}
          </span>
          <span
            className={`font-semibold ${isDay ? "text-sm" : "text-[11px]"} ${compact ? "min-w-0 truncate" : ""}`}
          >
            {arg.event.title}
            {inlineDetail && showDetails && secondaryLine ? (
              <span className="font-normal opacity-80">{` · ${secondaryLine}`}</span>
            ) : null}
          </span>
        </div>
        {!inlineDetail && showDetails && secondaryLine ? (
          <span
            className={`${isDay ? "text-xs" : "text-[10px]"} ${compact ? "truncate" : ""} opacity-80`}
          >
            {secondaryLine}
          </span>
        ) : null}
        {isDay && badges.length ? (
          <div className="mt-0.5 flex flex-wrap gap-1">
            {badges.map((badge) => (
              <span
                key={`${badge.tone}-${badge.label}`}
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  badge.tone === "emerald"
                    ? "bg-emerald-200/70 text-emerald-900 ring-1 ring-emerald-300/60 dark:bg-emerald-300/20 dark:text-emerald-100 dark:ring-emerald-300/30"
                    : badge.tone === "amber"
                      ? "bg-amber-200/70 text-amber-900 ring-1 ring-amber-300/60 dark:bg-amber-300/20 dark:text-amber-100 dark:ring-amber-300/30"
                      : "bg-sky-200/70 text-sky-900 ring-1 ring-sky-300/60 dark:bg-sky-300/20 dark:text-sky-100 dark:ring-sky-300/30"
                }`}
              >
                {badge.label}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <ProtectedRoute>
      <div className="space-y-6 p-3 sm:p-6">
        <div className="flex justify-center">
          <h1 className="text-3xl font-semibold">Calendario</h1>
        </div>

        <div className="rounded-3xl border border-sky-200/60 bg-white/20 p-4 text-sky-950 shadow-md shadow-sky-950/10 backdrop-blur dark:border-white/10 dark:bg-white/10 dark:text-white">
          <div className="grid grid-cols-1 items-end gap-4">
            {calendarContext === "trips" ||
            calendarContext === "payment_plans" ||
            calendarContext === "operator_dues" ? (
              <OperationOriginSelect value={origin} onChange={setOrigin} />
            ) : null}
            <div className="flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-sky-950/60 dark:text-white/60">
                Contexto
              </span>
              <div className="flex flex-wrap items-center gap-1 rounded-2xl border border-indigo-200/70 bg-indigo-100/20 p-1 shadow-inner shadow-indigo-950/5 dark:border-indigo-300/20 dark:bg-indigo-400/5 dark:shadow-none sm:rounded-full">
                {availableContexts.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    title={option.label}
                    onClick={() => setCalendarContext(option.value)}
                    className={`h-10 min-w-[108px] flex-1 cursor-pointer justify-center whitespace-nowrap rounded-full px-2 text-[11px] transition sm:px-3 sm:text-xs ${
                      calendarContext === option.value
                        ? "bg-indigo-100/5 text-indigo-950 shadow-sm shadow-indigo-950/10 ring-1 ring-indigo-200/80 dark:bg-indigo-400/5 dark:text-indigo-100 dark:ring-indigo-300/30"
                        : "text-sky-950/60 hover:bg-white/40 dark:text-white/60 dark:hover:bg-white/10"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-sky-200/60 pt-3 dark:border-white/10">
            <div className="flex flex-wrap items-center gap-2 text-xs text-sky-950/70 dark:text-white/70">
              <span className="rounded-full border border-white/20 bg-white/30 px-3 py-1 dark:bg-white/10">
                {calendarContextLabel}
              </span>
              {canShowNotesInfo && (
                <span className="rounded-full border border-white/20 bg-white/30 px-3 py-1 dark:bg-white/10">
                  {canManageCalendarNotes
                    ? "Elegí una fecha para ver o agregar notas"
                    : "Notas en modo solo lectura"}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowAdvancedFilters((prev) => !prev)}
              className="rounded-full border border-sky-200/80 bg-white/40 px-4 py-2 text-xs font-medium transition hover:bg-white/60 dark:border-white/10 dark:bg-white/5 dark:hover:bg-white/10"
            >
              {showAdvancedFilters
                ? "Ocultar filtros avanzados"
                : "Mostrar filtros avanzados"}
            </button>
          </div>

          {showAdvancedFilters && (
            <div className="mt-4 grid grid-cols-1 items-end gap-4 border-t border-sky-200/60 pt-4 dark:border-white/10 md:grid-cols-2">
              <div className="flex flex-col gap-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-sky-950/60 dark:text-white/60">
                  Vista
                </span>
                <div className="grid grid-cols-3 items-center gap-1 rounded-full border border-sky-200/70 bg-sky-100/20 p-1 shadow-inner shadow-sky-950/5 dark:border-white/10 dark:bg-white/5 dark:shadow-none">
                  {(
                    [
                      "dayGridMonth",
                      "dayGridWeek",
                      "dayGridDay",
                    ] as ViewOption[]
                  ).map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => handleViewChange(v)}
                      className={`h-9 min-w-0 cursor-pointer justify-center whitespace-nowrap rounded-full px-2 text-xs transition ${
                        currentView === v
                          ? "bg-white/80 text-sky-950 shadow-sm shadow-sky-950/10 ring-1 ring-sky-200/80 dark:bg-white/10 dark:text-white dark:ring-white/10"
                          : "text-sky-950/60 hover:bg-white/40 dark:text-white/60 dark:hover:bg-white/10"
                      }`}
                    >
                      {v === "dayGridMonth"
                        ? "Mes"
                        : v === "dayGridWeek"
                          ? "Semana"
                          : "Día"}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block cursor-text text-sm font-medium dark:text-white">
                  {activeRangeLabel}
                </label>
                <div className="mt-1 flex items-center gap-2">
                  <input
                    type="date"
                    value={activeDateRange.from}
                    onChange={(e) => setActiveDateRange("from", e.target.value)}
                    className="min-w-0 cursor-text rounded-2xl border border-sky-200/70 bg-white/20 p-2 text-sm outline-none transition focus:border-sky-300/80 focus:ring-2 focus:ring-sky-200/40 dark:border-white/10 dark:bg-white/10 dark:text-white dark:focus:border-white/30 dark:focus:ring-white/10 sm:px-3"
                  />
                  <span className="text-sky-950 dark:text-white">–</span>
                  <input
                    type="date"
                    value={activeDateRange.to}
                    onChange={(e) => setActiveDateRange("to", e.target.value)}
                    className="min-w-0 cursor-text rounded-2xl border border-sky-200/70 bg-white/20 p-2 text-sm outline-none transition focus:border-sky-300/80 focus:ring-2 focus:ring-sky-200/40 dark:border-white/10 dark:bg-white/10 dark:text-white dark:focus:border-white/30 dark:focus:ring-white/10 sm:px-3"
                  />
                </div>
              </div>

              {canShowTripsMode && (
                <div className="flex flex-col gap-1">
                  <span className="text-xs font-semibold uppercase tracking-wide text-sky-950/60 dark:text-white/60">
                    Tipo de viaje
                  </span>
                  <div className="flex flex-wrap items-center gap-1 rounded-full border border-emerald-200/70 bg-emerald-100/20 p-1 shadow-inner shadow-emerald-950/5 dark:border-emerald-300/20 dark:bg-emerald-400/5 dark:shadow-none">
                    <button
                      onClick={() => setOperationsMode("bookings")}
                      type="button"
                      className={`flex-1 cursor-pointer justify-center rounded-full px-4 py-2 text-xs transition ${
                        operationsMode === "bookings"
                          ? "bg-emerald-100/5 text-emerald-950 shadow-sm shadow-emerald-950/10 ring-1 ring-emerald-200/80 dark:bg-emerald-400/5 dark:text-emerald-100 dark:ring-emerald-300/30"
                          : "text-sky-950/60 hover:bg-white/40 dark:text-white/60 dark:hover:bg-white/10"
                      }`}
                    >
                      Reservas
                    </button>
                    <button
                      onClick={() => setOperationsMode("services")}
                      type="button"
                      className={`flex-1 cursor-pointer justify-center rounded-full px-4 py-2 text-xs transition ${
                        operationsMode === "services"
                          ? "bg-emerald-100/5 text-emerald-950 shadow-sm shadow-emerald-950/10 ring-1 ring-emerald-200/80 dark:bg-emerald-400/5 dark:text-emerald-100 dark:ring-emerald-300/30"
                          : "text-sky-950/60 hover:bg-white/40 dark:text-white/60 dark:hover:bg-white/10"
                      }`}
                    >
                      Servicios
                    </button>
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-1">
                <span className="text-xs font-semibold uppercase tracking-wide text-sky-950/60 dark:text-white/60">
                  Detalle
                </span>
                <div className="grid grid-cols-2 items-center gap-1 rounded-full border border-amber-200/70 bg-amber-100/20 p-1 shadow-inner shadow-amber-950/5 dark:border-amber-300/20 dark:bg-amber-400/5 dark:shadow-none">
                  <button
                    type="button"
                    onClick={() => setDetailMode("name")}
                    className={`h-10 min-w-0 cursor-pointer justify-center whitespace-nowrap rounded-full px-2 text-[11px] transition sm:text-xs ${
                      detailMode === "name"
                        ? "bg-amber-100/5 text-amber-950 shadow-sm shadow-amber-950/10 ring-1 ring-amber-200/80 dark:bg-amber-400/15 dark:text-amber-100 dark:ring-amber-300/30"
                        : "text-amber-900/70 hover:bg-amber-100/50 dark:text-amber-100/70 dark:hover:bg-amber-400/10"
                    }`}
                  >
                    Solo nombre
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailMode("detail")}
                    className={`h-10 min-w-0 cursor-pointer justify-center whitespace-nowrap rounded-full px-2 text-[11px] transition sm:text-xs ${
                      detailMode === "detail"
                        ? "bg-amber-100/5 text-amber-950 shadow-sm shadow-amber-950/10 ring-1 ring-amber-200/80 dark:bg-amber-400/15 dark:text-amber-100 dark:ring-amber-300/30"
                        : "text-amber-900/70 hover:bg-amber-100/50 dark:text-amber-100/70 dark:hover:bg-amber-400/10"
                    }`}
                  >
                    Nombre + detalle
                  </button>
                </div>
              </div>

              {canShowVendorFilter && (
                <div className="min-w-[200px]">
                  <label className="block cursor-text text-sm font-medium dark:text-white">
                    Vendedor
                  </label>
                  <input
                    list="vendors-list"
                    value={vendorInput}
                    onChange={(e) => setVendorInput(e.target.value)}
                    placeholder={
                      calendarScopeMode === "team"
                        ? "Buscar vendedor... (vacío = equipo)"
                        : "Buscar vendedor..."
                    }
                    className="mt-1 w-full appearance-none rounded-2xl border border-sky-200/70 bg-white/20 px-3 py-2 text-sm outline-none transition focus:border-sky-300/80 focus:ring-2 focus:ring-sky-200/40 dark:border-white/10 dark:bg-white/10 dark:text-white dark:focus:border-white/30 dark:focus:ring-white/10"
                  />
                  <datalist id="vendors-list">
                    {allowedVendors.map((v) => (
                      <option
                        key={v.id_user}
                        value={`${v.first_name} ${v.last_name}`}
                      />
                    ))}
                  </datalist>
                </div>
              )}

              {canShowPaxStatusFilter && (
                <div>
                  <label className="block cursor-text text-sm font-medium dark:text-white">
                    Estado pax
                  </label>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {clientStatusOptions.map((status) => (
                      <button
                        key={status}
                        type="button"
                        onClick={() => setSelectedClientStatus(status)}
                        className={`rounded-full px-3 py-1 text-xs transition ${getStatusPillClass(
                          status,
                          selectedClientStatus === status,
                        )}`}
                      >
                        {status}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {canShowFinanceStatusFilter && (
                <div>
                  <label className="block cursor-text text-sm font-medium dark:text-white">
                    Estado financiero
                  </label>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {financeStatusOptions.map((status) => (
                      <button
                        key={status}
                        type="button"
                        onClick={() => toggleFinanceStatus(status)}
                        className={`rounded-full px-3 py-1 text-xs transition ${getFinanceStatusPillClass(
                          status,
                          selectedFinanceStatuses.includes(status),
                        )}`}
                      >
                        {status}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div>
          <div
            className={`grid grid-cols-1 items-start gap-x-4 ${selectedDate ? "xl:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)]" : ""}`}
          >
            <div className="min-w-0 xl:col-start-1 xl:row-start-1">
              <div className="mb-4 flex items-center justify-center py-2">
                <div className={`flex ${weekTitle ? "gap-2 sm:gap-4" : "gap-4"}`}>
                  <button
                    ref={previousPeriodRef}
                    type="button"
                    onClick={() => calendarRef.current?.getApi().prev()}
                    className={`flex items-center text-sm tracking-wide text-sky-950/60 transition-all hover:text-sky-950 dark:text-white/60 hover:dark:text-white ${weekTitle ? "shrink-0" : "w-full"}`}
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      className="size-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth={1.4}
                      stroke="currentColor"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M15.75 19.5 8.25 12l7.5-7.5"
                      />
                    </svg>
                    anterior
                  </button>

                  <p
                    className={`flex items-center gap-1.5 font-semibold leading-snug text-sky-950 dark:text-white sm:gap-2 ${weekTitle ? "min-w-0 text-balance text-center text-sm sm:text-lg" : "text-lg sm:text-2xl"}`}
                  >
                    {weekTitle ?? calendarTitle}
                    {!weekTitle && (
                      <span className="text-sm font-light text-sky-950/80 dark:text-white/80">
                        {calendarYear}
                      </span>
                    )}
                  </p>

                  <button
                    onClick={() => calendarRef.current?.getApi().next()}
                    className={`flex items-center text-sm tracking-wide text-sky-950/60 transition-all hover:text-sky-950 dark:text-white/60 hover:dark:text-white ${weekTitle ? "shrink-0" : ""}`}
                  >
                    siguiente
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      className="size-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth={1.4}
                      stroke="currentColor"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="m8.25 4.5 7.5 7.5-7.5 7.5"
                      />
                    </svg>
                  </button>
                </div>
              </div>
              {showTripDepartures && (
                <p className="mb-2 text-xs text-sky-950/75 dark:text-sky-100/80">
                  <span
                    aria-hidden="true"
                    className={`mr-1.5 inline-block align-middle ${ONGOING_TRIP_DOT}`}
                  />
                  {operationsMode === "services" ? "Servicios" : "Viajes"} en
                  curso. Tocá un día o un nombre para ver el detalle.
                </p>
              )}
            </div>
            <div
              ref={calendarGridRef}
              onClickCapture={openDayOverflow}
              onKeyDownCapture={openDayOverflow}
              onKeyDown={moveBetweenDays}
              className={`overflow-hidden rounded-3xl border border-sky-200/60 bg-gradient-to-br from-white/60 via-white/10 to-sky-50/30 p-1 text-sky-950 shadow-md shadow-sky-950/10 backdrop-blur dark:border-white/10 dark:from-white/10 dark:via-white/5 dark:to-sky-900/10 dark:text-white sm:p-4 xl:col-start-1 xl:row-start-2 ${currentView !== "dayGridMonth" ? "xl:min-h-56" : ""} ${expandWeekGrid ? "xl:[&_.fc-dayGridWeek-view_.fc-daygrid-day-frame]:!min-h-[clamp(18rem,40dvh,21.5rem)]" : ""} [&_.fc-col-header-cell-cushion]:block [&_.fc-col-header-cell-cushion]:truncate [&_.fc-col-header-cell-cushion]:text-xs sm:[&_.fc-col-header-cell-cushion]:text-sm [&_.fc-daygrid-day-number:focus-visible]:rounded-md [&_.fc-daygrid-day-number:focus-visible]:outline [&_.fc-daygrid-day-number:focus-visible]:outline-2 [&_.fc-daygrid-day-number:focus-visible]:-outline-offset-2 [&_.fc-daygrid-day-number:focus-visible]:outline-sky-600`}
            >
              <FullCalendar
                ref={calendarRef}
                plugins={[dayGridPlugin, interactionPlugin]}
                initialView={currentView}
                timeZone="America/Argentina/Buenos_Aires"
                now={getCalendarNow}
                locale={esLocale}
                headerToolbar={false}
                dayHeaderFormat={{ weekday: "long" }}
                dayHeaderClassNames={() => ["capitalize"]}
                navLinks
                navLinkHint="Ver detalle del $0"
                navLinkDayClick={(date, event) =>
                  openDay(
                    date.toISOString().slice(0, 10),
                    event.target instanceof Element
                      ? event.target.closest<HTMLElement>("a[data-navlink]")
                      : null,
                  )
                }
                dayCellContent={renderDayCell}
                dayCellClassNames={({ date, isDisabled, view }) => {
                  if (isDisabled) return [];
                  const classes = ["cursor-pointer"];
                  if (date.toISOString().slice(0, 10) === selectedDate)
                    classes.push("calendar-day-selected");
                  if (isTripOverview(calendarContext, view.type))
                    classes.push("group/day");
                  else classes.push("hover:bg-sky-50/60", "dark:hover:bg-white/5");
                  return classes;
                }}
                dayCellDidMount={({ el }) => {
                  const control = el.querySelector(
                    ".fc-daygrid-day-number[data-navlink]",
                  );
                  control?.setAttribute("role", "button");
                  control?.setAttribute("aria-haspopup", "dialog");
                }}
                datesSet={({ view }) => {
                  const first = view.currentStart.toISOString().slice(0, 10);
                  const end = view.currentEnd.toISOString().slice(0, 10);
                  setVisibleRange((range) =>
                    range?.start === first && range.end === end
                      ? range
                      : { start: first, end },
                  );
                  if (!initialDayOpened.current) {
                    initialDayOpened.current = true;
                    setDaySelection({
                      day: {
                        date: view.calendar.getDate().toISOString().slice(0, 10),
                        control: null,
                        presentation: "inline",
                        focusRequest: null,
                      },
                    });
                  } else {
                    setDaySelection((selection) =>
                      selection &&
                      selection.day.date >= first &&
                      selection.day.date < end
                        ? selection
                        : null,
                    );
                  }

                  const dateFormat = new Intl.DateTimeFormat("es-AR", {
                    timeZone: "UTC",
                    month: "long",
                    day: view.type === "dayGridDay" ? "numeric" : undefined,
                  });
                  const title = dateFormat.format(view.currentStart);
                  setCalendarTitle(
                    title.charAt(0).toUpperCase() + title.slice(1),
                  );
                  setCalendarYear(first.slice(0, 4));
                }}
                fixedWeekCount={false}
                showNonCurrentDates={false}
                buttonText={{ today: "Hoy" }}
                views={
                  calendarContext === "trips" ? TRIP_OVERVIEW_VIEWS : undefined
                }
                moreLinkContent={({ shortText, text }) => (
                  <>
                    <span className="sr-only">
                      Ver todos los eventos del día.{" "}
                    </span>
                    <span aria-hidden="true" className="sm:hidden">
                      {shortText}
                    </span>
                    <span className="sr-only sm:not-sr-only">{text}</span>
                  </>
                )}
                moreLinkClassNames="max-w-full truncate font-semibold focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-sky-600"
                moreLinkDidMount={({ el }) => {
                  el.setAttribute("role", "button");
                  el.setAttribute("aria-haspopup", "dialog");
                  el.removeAttribute("aria-controls");
                  el.removeAttribute("aria-expanded");
                }}
                events={gridEvents}
                eventClassNames={eventClassNames}
                eventContent={renderEventContent}
                eventDidMount={handleEventDidMount}
                eventClick={handleEventClick}
                dateClick={({ dateStr }) => openDay(dateStr)}
                height="auto"
              />
            </div>
            {daySelection && (
              <div className="relative min-w-0 xl:col-start-2 xl:row-start-2 xl:self-stretch">
                <DayDetailPanel
                  day={daySelection.day}
                  events={dayEvents}
                  selectedEventId={selectedEventId}
                  loading={loadingEvents}
                  failed={eventsFailed}
                  canOpenPaymentPlans={canOpenPaymentPlans}
                  canOpenOperatorPayments={canOpenOperatorPayments}
                  onClose={closeDay}
                  onMoveDay={movePanelDay}
                  onOpenNote={(event) => openNote(event, event.start)}
                  onCreateNote={
                    calendarContext === "notes" && canManageCalendarNotes
                      ? openNewNote
                      : undefined
                  }
                />
              </div>
            )}
            {loadingEvents && (
              <div
                role="status"
                aria-label="Cargando eventos"
                className="mt-3 flex justify-center xl:col-start-1 xl:row-start-3"
              >
                <Spinner />
              </div>
            )}
            {eventsFailed && !selectedDate && (
              <p
                role="status"
                className="mt-3 text-center text-sm text-sky-950 dark:text-white xl:col-start-1 xl:row-start-3"
              >
                No se pudieron cargar los eventos.
              </p>
            )}
          </div>
        </div>

        {noteModal.open && (
          <dialog
            ref={noteDialogRef}
            aria-labelledby="calendar-note-heading"
            onCancel={(event) => {
              event.preventDefault();
              if (!loadingNote)
                setNoteModal((note) => ({ ...note, open: false }));
            }}
            className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg rounded-3xl border border-sky-200 bg-sky-50 p-6 text-sky-950 shadow-xl backdrop:bg-slate-950/35 dark:border-white/10 dark:bg-slate-900 dark:text-white"
          >
            {noteModal.mode === "create" && (
              <>
                <h2
                  id="calendar-note-heading"
                  className="mb-2 flex justify-between text-lg font-semibold dark:text-white"
                >
                  Nueva nota
                  <span className="text-base font-normal">
                    {formatDateInBuenosAires(noteModal.date)}
                  </span>
                </h2>
                <input
                  type="text"
                  placeholder="Título"
                  aria-label="Título"
                  value={form.title}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, title: e.target.value }))
                  }
                  disabled={loadingNote}
                  className={`mb-2 w-full rounded-2xl border border-sky-950/10 bg-white/10 px-3 py-2 outline-none dark:border-white/10 dark:bg-white/10 dark:text-white ${
                    loadingNote ? "cursor-not-allowed opacity-50" : ""
                  }`}
                />
                <textarea
                  placeholder="Contenido"
                  aria-label="Contenido"
                  value={form.content}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, content: e.target.value }))
                  }
                  disabled={loadingNote}
                  rows={4}
                  className={`mb-4 w-full rounded-2xl border border-sky-950/10 bg-white/10 px-3 py-2 outline-none dark:border-white/10 dark:bg-white/10 dark:text-white ${
                    loadingNote ? "cursor-not-allowed opacity-50" : ""
                  }`}
                />
                <div className="flex justify-end gap-2">
                  <button
                    aria-label="Cerrar nota"
                    onClick={() => setNoteModal((m) => ({ ...m, open: false }))}
                    className="rounded-full bg-red-600 px-6 py-2 text-center text-red-100 shadow-sm shadow-red-950/20 transition-transform hover:scale-95 active:scale-90 dark:bg-red-800"
                    disabled={loadingNote}
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth={1.5}
                      stroke="currentColor"
                      className="size-6"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M6 18 18 6M6 6l12 12"
                      />
                    </svg>
                  </button>
                  <button
                    onClick={submitNote}
                    disabled={loadingNote}
                    className={`rounded-full bg-sky-100 px-6 py-2 text-sky-950 shadow-sm shadow-sky-950/20 transition-transform hover:scale-95 active:scale-90 dark:bg-white/10 dark:text-white dark:backdrop-blur ${
                      loadingNote
                        ? "cursor-not-allowed bg-sky-100/80 text-sky-950/80 dark:text-white/50"
                        : ""
                    }`}
                  >
                    {loadingNote ? <Spinner /> : "Crear"}
                  </button>
                </div>
              </>
            )}

            {noteModal.mode === "view" && (
              <>
                <h2
                  id="calendar-note-heading"
                  className="mb-2 text-xl font-semibold dark:text-white"
                >
                  {noteModal.title}
                </h2>
                <p className="mb-1 text-sm text-gray-500 dark:text-gray-400">
                  Creada por <strong>{noteModal.creator}</strong> el{" "}
                  {formatDateInBuenosAires(noteModal.date)}
                </p>
                <div className="mb-6 whitespace-pre-wrap dark:text-white">
                  {noteModal.content || <em>(Sin contenido adicional)</em>}
                </div>
                <div className="flex gap-3">
                  {canManageCalendarNotes && (
                    <>
                      <button
                        aria-label="Editar nota"
                        onClick={onEditClick}
                        className="rounded-full bg-sky-100 px-6 py-2 text-sky-950 shadow-sm shadow-sky-950/20 transition-transform hover:scale-95 active:scale-90 dark:bg-white/10 dark:text-white dark:backdrop-blur"
                      >
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          fill="none"
                          viewBox="0 0 24 24"
                          strokeWidth={1.5}
                          stroke="currentColor"
                          className="size-6"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10"
                          />
                        </svg>
                      </button>
                      <button
                        aria-label="Eliminar nota"
                        onClick={() =>
                          noteModal.id !== undefined && deleteNote(noteModal.id)
                        }
                        className={`rounded-full bg-red-600 px-6 py-2 text-center text-red-100 shadow-sm shadow-red-950/20 transition-transform hover:scale-95 active:scale-90 dark:bg-red-800 ${
                          loadingNote
                            ? "cursor-not-allowed bg-red-600/80 text-red-100/80 dark:bg-red-800/80"
                            : ""
                        }`}
                        disabled={loadingNote}
                      >
                        {loadingNote ? (
                          <Spinner />
                        ) : (
                          <svg
                            xmlns="http://www.w3.org/2000/svg"
                            fill="none"
                            viewBox="0 0 24 24"
                            strokeWidth={1.5}
                            stroke="currentColor"
                            className="size-6"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0"
                            />
                          </svg>
                        )}
                      </button>
                    </>
                  )}

                  <div className="flex w-full justify-end">
                    <button
                      aria-label="Cerrar nota"
                      onClick={() =>
                        setNoteModal((m) => ({ ...m, open: false }))
                      }
                      className="rounded-full bg-sky-100 px-6 py-2 text-sky-950 shadow-sm shadow-sky-950/20 transition-transform hover:scale-95 active:scale-90 dark:bg-white/10 dark:text-white dark:backdrop-blur"
                      disabled={loadingNote}
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        fill="none"
                        viewBox="0 0 24 24"
                        strokeWidth={1.5}
                        stroke="currentColor"
                        className="size-6"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M6 18 18 6M6 6l12 12"
                        />
                      </svg>
                    </button>
                  </div>
                </div>
              </>
            )}

            {noteModal.mode === "edit" && (
              <>
                <h2
                  id="calendar-note-heading"
                  className="mb-2 text-xl font-semibold dark:text-white"
                >
                  Editar nota: {noteModal.date}
                </h2>
                <input
                  type="text"
                  placeholder="Título"
                  aria-label="Título"
                  value={form.title}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, title: e.target.value }))
                  }
                  disabled={loadingNote}
                  className={`mb-2 w-full rounded-2xl border border-sky-950/10 bg-white/10 px-3 py-2 outline-none dark:border-white/10 dark:bg-white/10 dark:text-white ${
                    loadingNote ? "cursor-not-allowed opacity-50" : ""
                  }`}
                />
                <textarea
                  placeholder="Contenido"
                  aria-label="Contenido"
                  value={form.content}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, content: e.target.value }))
                  }
                  disabled={loadingNote}
                  rows={4}
                  className={`mb-4 w-full rounded-2xl border border-sky-950/10 bg-white/10 px-3 py-2 outline-none dark:border-white/10 dark:bg-white/10 dark:text-white ${
                    loadingNote ? "cursor-not-allowed opacity-50" : ""
                  }`}
                />
                <div className="flex justify-between">
                  <button
                    onClick={updateNote}
                    disabled={loadingNote}
                    className={`rounded-full bg-sky-100 px-6 py-2 text-sky-950 shadow-sm shadow-sky-950/20 transition-transform hover:scale-95 active:scale-90 dark:bg-white/10 dark:text-white dark:backdrop-blur ${
                      loadingNote
                        ? "cursor-not-allowed bg-sky-100/80 text-sky-950/80 dark:text-white/50"
                        : ""
                    }`}
                  >
                    {loadingNote ? "Guardando..." : "Guardar"}
                  </button>
                  <button
                    aria-label="Cerrar nota"
                    onClick={() => setNoteModal((m) => ({ ...m, open: false }))}
                    className="rounded-full bg-red-600 px-6 py-2 text-center text-red-100 shadow-sm shadow-red-950/20 transition-transform hover:scale-95 active:scale-90 dark:bg-red-800"
                    disabled={loadingNote}
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth={1.5}
                      stroke="currentColor"
                      className="size-6"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M6 18 18 6M6 6l12 12"
                      />
                    </svg>
                  </button>
                </div>
              </>
            )}
          </dialog>
        )}
      </div>
    </ProtectedRoute>
  );
}
