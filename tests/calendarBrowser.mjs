// node tests/calendarBrowser.mjs
// Uses the actual calendar and authenticated UI with intercepted, synthetic API responses.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import postcss from "postcss";
import puppeteer from "puppeteer";
import tailwindcss from "tailwindcss";

const root = fileURLToPath(new URL("../", import.meta.url));
const fixtureOrigin = "https://calendar-fixture.test";
const {
  outputFiles: [bundle],
} = await build({
  absWorkingDir: root,
  bundle: true,
  write: false,
  jsx: "automatic",
  banner: { js: "var process = { env: {} };" },
  define: {
    "process.env.NODE_ENV": '"development"',
    "process.env.NEXT_PUBLIC_DEBUG_AUTH": '""',
  },
  stdin: {
    resolveDir: root,
    loader: "tsx",
    contents: `
      import { createRoot } from "react-dom/client";
      import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
      import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
      import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
      import { AuthProvider } from "./src/context/AuthContext";
      import Calendar from "./src/app/calendar/page";
      const router = {
        push: (url) => history.pushState(null, "", url),
        prefetch: async () => {},
      };
      createRoot(document.getElementById("root")).render(
        <AppRouterContext.Provider value={router}>
          <RouterContext.Provider value={router}>
            <PathnameContext.Provider value="/calendar">
              <AuthProvider><Calendar /></AuthProvider>
            </PathnameContext.Provider>
          </RouterContext.Provider>
        </AppRouterContext.Provider>
      );
    `,
  },
});
const css = await postcss([tailwindcss(`${root}tailwind.config.ts`)]).process(
  await readFile(`${root}src/app/globals.css`, "utf8"),
  { from: `${root}src/app/globals.css` },
);

const peakDate = "2026-12-08";
const longTrips = Array.from({ length: 48 }, (_, index) => ({
  id: `b-${index + 1}`,
  title: `Viaje ficticio ${String(index + 1).padStart(2, "0")} con un nombre muy largo`,
  start: peakDate,
  extendedProps: {
    bookingPublicId: `fixture-${index + 1}`,
    returnDate: "2026-12-17",
    details: "Detalle completo de la reserva ficticia.",
    clientStatus: index < 2 ? "Pago" : "Pendiente",
  },
}));
const previousMonthTrip = {
  id: "b-101",
  title: "Viaje del mes anterior",
  start: "2026-11-27T00:00:00.000Z",
  extendedProps: { returnDate: "2026-12-03" },
};
const nextMonthTrip = {
  id: "b-102",
  title: "Viaje a través de Año Nuevo",
  start: "2026-12-30",
  extendedProps: { returnDate: "2027-01-04" },
};
const singleDay = {
  id: "b-103",
  title: "Viaje de un día",
  start: peakDate,
  extendedProps: { clientStatus: "Pago" },
};
const trips = [...longTrips, previousMonthTrip, nextMonthTrip, singleDay];
const service = {
  id: "s-201",
  title: "Traslado y alojamiento de prueba",
  start: "2026-12-21",
  extendedProps: {
    kind: "service",
    bookingPublicId: "fixture-service",
    returnDate: "2026-12-23",
    serviceType: "Alojamiento",
    destination: "Bariloche",
  },
};
const group = {
  id: "group-departure-301",
  title: "Salida grupal de prueba",
  start: "2026-12-21",
  extendedProps: {
    kind: "booking",
    origin: "groups",
    groupId: 301,
    returnDate: "2026-12-23",
    paxCount: 16,
  },
};
const sampleUser = {
  id_user: 501,
  first_name: "Usuario",
  last_name: "Ficticio",
  role: "gerente",
  id_agency: 1,
};

const fixedResponses = new Map([
  ["/api/auth/session", { token: "calendar-fixture-token" }],
  ["/api/user/role", { role: sampleUser.role }],
  ["/api/agency/plan", { has_plan: true, plan_key: "medio" }],
  ["/api/user/profile", sampleUser],
  ["/api/users", [sampleUser]],
  ["/api/resources/config", { rules: [] }],
]);

const browser = await puppeteer.launch({
  headless: "shell",
  pipe: true,
  args: [
    "--no-sandbox",
    "--single-process",
    "--disable-background-networking",
    "--host-resolver-rules=MAP * ~NOTFOUND",
  ],
});

const requests = [];
const unexpectedRequests = [];
const browserErrors = [];
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await page.emulateTimezone("UTC");
  await page.evaluateOnNewDocument(() => {
    // The UTC date is December 8 while Buenos Aires is still on December 7.
    const date = new Date("2026-12-08T01:30:00Z");
    const realDate = Date;
    globalThis.Date = new Proxy(realDate, {
      construct(target, args) {
        return new target(...(args.length ? args : [date]));
      },
      get(target, key) {
        return key === "now" ? () => date.getTime() : Reflect.get(target, key);
      },
    });
  });
  await page.setRequestInterception(true);
  page.on("request", async (request) => {
    const url = new URL(request.url());
    if (url.protocol === "data:") return request.continue();
    if (url.origin === fixtureOrigin) {
      if (url.pathname === "/calendar") {
        return request.respond({
          status: 200,
          contentType: "text/html",
          body: '<!DOCTYPE html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/calendar.css"><div id="root"></div><script defer src="/calendar.js"></script></html>',
        });
      }
      if (url.pathname === "/calendar.js")
        return request.respond({
          status: 200,
          contentType: "text/javascript",
          body: bundle.text,
        });
      if (url.pathname === "/calendar.css")
        return request.respond({
          status: 200,
          contentType: "text/css",
          body: css.css,
        });
      if (url.pathname === "/api/calendar") {
        assert.equal(request.method(), "GET");
        assert.equal(
          request.headers().authorization,
          "Bearer calendar-fixture-token",
        );
        requests.push(url.searchParams);
        const status = url.searchParams.get("clientStatus");
        const from = url.searchParams.get("from");
        const to = url.searchParams.get("to");
        const origin = url.searchParams.get("origin");
        const fixtures =
          url.searchParams.get("mode") === "services"
            ? [service]
            : [...trips, group];
        const events =
          url.searchParams.get("operationsKinds") === "trips"
            ? fixtures.filter((trip) => {
                const departure = trip.start.slice(0, 10);
                const returnDate = trip.extendedProps.returnDate ?? departure;
                return (
                  (origin === "all" ||
                    (trip.extendedProps.origin ?? "standard") === origin) &&
                  (!status || trip.extendedProps.clientStatus === status) &&
                  (!from || returnDate >= from) &&
                  (!to || departure <= to)
                );
              })
            : [];
        return request.respond({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(events),
        });
      }
      if (fixedResponses.has(url.pathname))
        return request.respond({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(fixedResponses.get(url.pathname)),
        });
      if (url.pathname === "/favicon.ico")
        return request.respond({ status: 204 });
    }
    unexpectedRequests.push(request.url());
    return request.abort();
  });

  const dialog = "#calendar-day-detail";
  const closeButton = `${dialog} button[aria-label="Cerrar detalle del día"]`;
  const previousDay = `${dialog} button[aria-label="Día anterior"]`;
  const nextDay = `${dialog} button[aria-label="Día siguiente"]`;
  const selected = `${dialog} li[data-selected="true"]`;
  const selectedCell = ".fc-daygrid-day.calendar-day-selected";
  const week = ".fc-dayGridWeek-view";
  const cell = (date) => `.fc-daygrid-day[data-date="${date}"]`;
  const number = (date) => `${cell(date)} .fc-daygrid-day-number`;
  const ongoing = (date) => `${number(date)} [data-calendar-ongoing]`;
  const activate = (selector) =>
    page.viewport()?.hasTouch ? page.tap(selector) : page.click(selector);
  const clickVisible = (selector) =>
    page.locator(selector).setVisibility("visible").click();
  const clickText = (label) =>
    clickVisible(
      `::-p-xpath(//button[normalize-space(.)=${JSON.stringify(label)}])`,
    );
  const close = async () => {
    await page.click(closeButton);
    await page.waitForSelector(dialog, { hidden: true });
    assert.equal(await page.$(selectedCell), null);
  };
  const waitForFocus = (selector) =>
    page.waitForFunction(
      (target) => document.activeElement?.matches(target),
      {},
      selector,
    );
  const dayActionText = (date) =>
    page.$eval(number(date), (control) =>
      [...control.querySelectorAll('[aria-hidden="true"]')]
        .map((part) => part.innerText)
        .join(" "),
    );
  const dayAccessibility = async (date) => {
    const control = await page.$(number(date));
    assert.ok(control);
    try {
      const metadata = await page.accessibility.snapshot({ root: control });
      assert.equal(metadata?.role, "button");
      return [metadata.name, metadata.description].filter(Boolean).join(" ");
    } finally {
      await control.dispose();
    }
  };
  const dayStyle = (date) =>
    page.$eval(cell(date), (element) => {
      const { backgroundColor, boxShadow } = getComputedStyle(element);
      const numeral = element.querySelector(".calendar-day-numeral");
      const marker = element.querySelector("[data-calendar-ongoing]");
      const numberBounds = numeral.getBoundingClientRect();
      const markerBounds = marker?.getBoundingClientRect();
      const numberStyle = getComputedStyle(numeral);
      const text = new Range();
      text.selectNodeContents(numeral);
      const textBounds = text.getBoundingClientRect();
      return {
        backgroundColor,
        boxShadow,
        numberFill: numberStyle.backgroundColor,
        radius: numberStyle.borderTopLeftRadius,
        width: numberBounds.width,
        height: numberBounds.height,
        centerOffset: Math.abs(
          (textBounds.left +
            textBounds.right -
            numberBounds.left -
            numberBounds.right) /
            2,
        ),
        markerGap: markerBounds ? numberBounds.left - markerBounds.right : null,
      };
    });
  const expectNumeralCircle = (style, unselectedFill) => {
    assert.equal(style.boxShadow, "none");
    assert.ok(style.width >= 22 && style.width <= 26);
    assert.equal(style.width, style.height);
    assert.ok(parseFloat(style.radius) >= style.width / 2);
    assert.ok(
      style.centerOffset <= 1,
      "El número queda centrado en el círculo",
    );
    assert.notEqual(style.numberFill, unselectedFill);
    if (style.markerGap !== null)
      assert.ok(style.markerGap > 0, "El punto queda separado del círculo");
  };
  const expectDay = async (date, expectedTitles) => {
    await page.waitForFunction(
      (selector, day, count) => {
        const panel = document.querySelector(selector);
        return (
          panel?.open &&
          panel.querySelector("time")?.dateTime === day &&
          panel.querySelectorAll("li").length === count
        );
      },
      {},
      dialog,
      date,
      expectedTitles.length,
    );
    await page.waitForSelector(
      `${cell(date)}.calendar-day-selected[aria-selected="true"]`,
    );
    assert.deepEqual(
      await page.$$eval(selectedCell, (items) =>
        items.map((item) => item.dataset.date),
      ),
      [date],
      "La fecha del panel es la única celda resaltada",
    );
    assert.deepEqual(
      (
        await page.$$eval(`${dialog} li h3`, (titles) =>
          titles.map((title) => title.textContent),
        )
      ).sort(),
      [...expectedTitles].sort(),
      `Eventos del ${date}`,
    );
  };
  const moveDay = async (button, date, expectedTitles) => {
    await page.focus(button);
    await page.keyboard.press("Enter");
    await expectDay(date, expectedTitles);
    await waitForFocus(button);
  };
  const expectSelected = async (title) => {
    assert.equal(page.url(), `${fixtureOrigin}/calendar`);
    assert.equal(
      await page.$eval(
        `${dialog} li:first-child h3`,
        (item) => item.textContent,
      ),
      title,
    );
    await waitForFocus(`${selected} h3`);
  };
  const expectPanelHeaderVisible = async () => {
    assert.ok(
      await page.$eval(
        dialog,
        (panel, close) =>
          [
            panel.querySelector("header time"),
            document.querySelector(close),
          ].every((item) => {
            const { top, bottom } = item.getBoundingClientRect();
            return top >= 0 && bottom <= innerHeight;
          }),
        closeButton,
      ),
      "La fecha y el botón de cierre quedan visibles al abrir el panel con la grilla desplazada",
    );
  };
  const visibleBelowPanelHeader = (selector) =>
    page.$eval(selector, (element) => {
      const panel = element.closest("dialog");
      const header = panel.querySelector("header").getBoundingClientRect();
      const bounds = element.getBoundingClientRect();
      return (
        bounds.top >= Math.max(header.bottom, 0) &&
        bounds.bottom <=
          Math.min(panel.getBoundingClientRect().bottom, innerHeight)
      );
    });
  const weekLayout = () =>
    page.$eval(week, (view) => {
      const isVisible = (element) =>
        element.getClientRects().length > 0 &&
        getComputedStyle(element).visibility === "visible";
      const cards = [...view.querySelectorAll(".fc-daygrid-event")];
      const columns = [...view.querySelectorAll(".fc-daygrid-day")];
      return {
        height: Math.round(view.getBoundingClientRect().height),
        multiDaySegments: cards.filter(
          (card) => !card.matches(".fc-event-start.fc-event-end"),
        ).length,
        rows: columns.map((column) => ({
          date: column.dataset.date,
          count: [
            ...column.querySelectorAll(
              ".fc-daygrid-event, .fc-daygrid-more-link",
            ),
          ].filter(isVisible).length,
        })),
        fitsColumns: cards.filter(isVisible).every((card) => {
          const column = card
            .closest(".fc-daygrid-day")
            ?.getBoundingClientRect();
          const bounds = card.getBoundingClientRect();
          return (
            column && bounds.left >= column.left && bounds.right <= column.right
          );
        }),
        documentWidth: document.documentElement.scrollWidth,
      };
    });
  const expectPanelLayout = async () => {
    const layout = await page.$eval(dialog, (panel) => {
      const left = panel.getBoundingClientRect().left + panel.clientLeft;
      const right = left + panel.clientWidth;
      const heading = panel.querySelector("h2").getBoundingClientRect();
      const list = panel.querySelector("ul").getBoundingClientRect();
      const rows = [...panel.querySelectorAll("li")];
      return {
        listEdges: [list.left - left, right - list.right],
        rowEdges: rows.flatMap((row) => {
          const bounds = row.getBoundingClientRect();
          return [bounds.left - left, right - bounds.right];
        }),
        gaps: rows.map((row, index) => {
          const previousBottom = index
            ? rows[index - 1].getBoundingClientRect().bottom
            : list.top;
          return row.getBoundingClientRect().top - previousBottom;
        }),
        padding: heading.left - left,
        headingOffsets: rows.map(
          (row) =>
            row.querySelector("h3").getBoundingClientRect().left - heading.left,
        ),
      };
    });
    const aligned = (offsets) =>
      offsets.every((offset) => Math.abs(offset) <= 1);
    assert.ok(
      aligned(layout.listEdges),
      "La lista ocupa todo el ancho del panel",
    );
    assert.ok(
      aligned(layout.rowEdges),
      "Las filas llegan a los bordes del panel",
    );
    assert.ok(aligned(layout.gaps), "Las filas quedan contiguas");
    assert.ok(layout.padding > 0, "El encabezado conserva su relleno interior");
    assert.ok(
      aligned(layout.headingOffsets),
      "El contenido de cada fila se alinea al encabezado",
    );
  };
  const expectInlinePanel = async (width, scrollable = false) => {
    const layout = await page.$eval(
      dialog,
      (panel, checkScroll) => {
        const grid = document
          .querySelector(".fc")
          .parentElement.getBoundingClientRect();
        const bounds = panel.getBoundingClientRect();
        const originalScroll = scrollY;
        let internalScrollMoved = false;
        if (
          checkScroll &&
          /auto|scroll/.test(getComputedStyle(panel).overflowY)
        ) {
          const originalTop = panel.scrollTop;
          panel.scrollTop += 150;
          internalScrollMoved = panel.scrollTop > originalTop;
          panel.scrollTop = originalTop;
        }
        return {
          topGap: bounds.top - grid.top,
          bottomGap: bounds.bottom - grid.bottom,
          mobileGap: bounds.top - grid.bottom,
          modal: panel.matches(":modal"),
          internalScrollMoved,
          pageScrollMoved: scrollY !== originalScroll,
        };
      },
      scrollable,
    );
    assert.equal(layout.modal, false);
    if (width >= 1280) {
      assert.ok(
        Math.abs(layout.topGap) <= 1,
        "Inicio del panel alineado a la grilla",
      );
      assert.ok(
        Math.abs(layout.bottomGap) <= 1,
        "Fin del panel alineado a la grilla",
      );
    } else {
      assert.ok(layout.mobileGap >= 0, "Panel inline debajo de la grilla");
    }
    if (scrollable) {
      assert.ok(
        layout.internalScrollMoved,
        "El listado se desplaza dentro del panel",
      );
      assert.equal(layout.pageScrollMoved, false);
    }
  };
  const selectCard = async ({ title, start }, ariaLabel, key) => {
    const accessibleName = JSON.stringify(`${ariaLabel} ${title}`);
    const card = `${cell(start)} .fc-daygrid-event[role="button"][aria-haspopup="dialog"][aria-label=${accessibleName}]`;
    await page.waitForSelector(card, { visible: true });
    if (key) {
      await page.focus(card);
      await page.keyboard.press(key);
    } else {
      await activate(
        `::-p-xpath(//*[@aria-label=${accessibleName}]//span[normalize-space(.)=${JSON.stringify(title)}])`,
      );
    }
    return card;
  };
  const followSelectedLink = async (href, label) => {
    const link = `${selected} a[href=${JSON.stringify(href)}]`;
    assert.match(await page.$eval(link, (item) => item.textContent), label);
    await activate(link);
    await page.waitForFunction((path) => location.pathname === path, {}, href);
    await page.evaluate(() => history.replaceState(null, "", "/calendar"));
    await close();
  };
  const metrics = () =>
    page.$eval(".fc-dayGridMonth-view", (grid) => ({
      height: Math.round(grid.getBoundingClientRect().height),
      weekHeights: [...grid.querySelectorAll(".fc-daygrid-body tbody tr")].map(
        (week) => Math.round(week.getBoundingClientRect().height),
      ),
      width: Math.round(grid.getBoundingClientRect().width),
      documentWidth: document.documentElement.scrollWidth,
      eventSegments: grid.querySelectorAll(".fc-daygrid-event").length,
    }));

  for (const width of [1440, 375]) {
    await page.setViewport({
      width,
      height: 900,
      deviceScaleFactor: 1,
      isMobile: width < 640,
      hasTouch: width < 640,
    });
    await page.goto(`${fixtureOrigin}/calendar`);
    await page.waitForSelector(".fc-dayGridMonth-view .fc-daygrid-event");
    const loaded = await metrics();
    console.log("Diciembre", width, loaded);
    assert.equal(loaded.weekHeights.length, 5);
    assert.ok(loaded.height < 720, `Altura del mes: ${loaded.height}px`);
    assert.equal(loaded.documentWidth, width);
    assert.ok(Math.max(...loaded.weekHeights) < 170);

    const expectedPeakTitles = [
      ...longTrips.map((trip) => trip.title),
      singleDay.title,
    ];
    const today = "2026-12-07";
    await expectDay(today, []);
    assert.ok(await page.$(`${cell(today)}.fc-day-today`));
    assert.ok(await page.$(`${number(today)}[aria-current="date"]`));
    assert.match(await dayAccessibility(today), /Día seleccionado/);
    const todayStyle = await dayStyle(today);
    const unselectedPeak = await dayStyle(peakDate);
    expectNumeralCircle(todayStyle, unselectedPeak.numberFill);
    await expectInlinePanel(width);
    assert.deepEqual(
      await page.evaluate(() => ({
        y: scrollY,
        focused: document.activeElement?.tagName,
      })),
      { y: 0, focused: "BODY" },
    );
    await moveDay(nextDay, peakDate, expectedPeakTitles);
    await expectInlinePanel(width, true);
    const selectedPeak = await dayStyle(peakDate);
    expectNumeralCircle(selectedPeak, unselectedPeak.numberFill);
    assert.notEqual(
      selectedPeak.backgroundColor,
      unselectedPeak.backgroundColor,
    );
    assert.equal(
      (await dayStyle(today)).backgroundColor,
      todayStyle.backgroundColor,
    );
    assert.notEqual((await dayStyle(today)).numberFill, todayStyle.numberFill);
    assert.ok(
      await page.$(`${cell(today)}.fc-day-today[aria-selected="false"]`),
    );
    assert.ok(await page.$(`${number(today)}[aria-current="date"]`));
    assert.equal(await page.$(`${number(peakDate)}[aria-current]`), null);
    assert.match(await dayAccessibility(peakDate), /Día seleccionado/);
    assert.doesNotMatch(await dayAccessibility(today), /Día seleccionado/);

    await page.evaluate(() => document.documentElement.classList.add("dark"));
    const darkToday = await dayStyle(today);
    const darkSelected = await dayStyle(peakDate);
    const darkUnselected = await dayStyle("2026-12-04");
    assert.notEqual(darkToday.backgroundColor, darkSelected.backgroundColor);
    assert.notEqual(
      darkUnselected.backgroundColor,
      darkSelected.backgroundColor,
    );
    expectNumeralCircle(darkSelected, darkUnselected.numberFill);
    await moveDay(previousDay, today, []);
    assert.equal(
      (await dayStyle(today)).backgroundColor,
      darkToday.backgroundColor,
    );
    expectNumeralCircle(await dayStyle(today), darkUnselected.numberFill);
    await page.evaluate(() =>
      document.documentElement.classList.remove("dark"),
    );

    const overflow = `${cell(peakDate)} .fc-daygrid-more-link`;
    const followingDate = "2026-12-09";
    assert.match(
      await page.$eval(overflow, (link) => link.textContent),
      /\+47 más/,
    );
    assert.match(await dayAccessibility(peakDate), /\b49\s+salidas/);
    assert.match(await dayAccessibility(followingDate), /\b48\s+en\s+curso/);
    assert.doesNotMatch(
      await dayAccessibility("2026-12-04"),
      /salidas|en curso/,
    );
    assert.equal((await dayActionText(peakDate)).trim(), "8");
    assert.equal((await dayActionText(followingDate)).trim(), "9");
    assert.equal(
      await page.$eval(
        "body",
        (body) => (body.innerText.match(/Viajes en curso\./g) ?? []).length,
      ),
      1,
    );
    assert.ok(await page.$(ongoing(followingDate)));
    assert.equal(await page.$(ongoing(peakDate)), null);
    assert.equal(await page.$(ongoing("2026-12-04")), null);
    for (const ongoingDate of ["2026-12-01", "2026-12-13", "2026-12-17"]) {
      assert.equal(
        await page.$(`${cell(ongoingDate)} .fc-daygrid-event`),
        null,
      );
    }
    await activate(overflow);
    await expectDay(peakDate, expectedPeakTitles);
    assert.equal(await page.$(".fc-more-popover"), null);
    assert.ok(
      await page.$(`${dialog} a[href="/bookings/services/fixture-48"]`),
    );
    assert.equal(
      await page.$eval(dialog, (panel) => panel.matches(":modal")),
      width < 1280,
    );
    await close();
    assert.equal(
      (await dayStyle(peakDate)).numberFill,
      unselectedPeak.numberFill,
    );
    assert.ok(await page.$(`${cell(peakDate)}[aria-selected="false"]`));
    await waitForFocus(overflow);
    await page.keyboard.press("Space");
    await expectDay(peakDate, expectedPeakTitles);
    await close();
    const booking = longTrips[0];
    const bookingLabel = "Ver detalle de la reserva";
    const bookingCard = await selectCard(booking, bookingLabel);
    await expectDay(peakDate, expectedPeakTitles);
    await expectSelected(booking.title);
    await expectPanelLayout();
    await moveDay(
      nextDay,
      followingDate,
      longTrips.map((trip) => trip.title),
    );
    assert.equal(await page.$(selected), null);
    await page.keyboard.press("Escape");
    await page.waitForSelector(dialog, { hidden: true });
    await waitForFocus(bookingCard);
    await page.keyboard.press("Enter");
    await expectDay(peakDate, expectedPeakTitles);
    await expectSelected(booking.title);
    await followSelectedLink("/bookings/services/fixture-1", /Abrir reserva/);

    await activate(number(peakDate));
    await expectDay(peakDate, expectedPeakTitles);
    assert.equal(await page.$(selected), null);
    await page.keyboard.press("Escape");
    await page.waitForSelector(dialog, { hidden: true });

    await waitForFocus(number(peakDate));
    await page.keyboard.press("ArrowRight");
    await waitForFocus(number(followingDate));
    await page.keyboard.press("Enter");
    await expectDay(
      followingDate,
      longTrips.map((trip) => trip.title),
    );
    await close();

    for (const [date, expectedTitles] of [
      ["2026-12-01", [previousMonthTrip.title]],
      ["2026-12-03", [previousMonthTrip.title]],
      ["2026-12-04", []],
      ["2026-12-13", longTrips.map((trip) => trip.title)],
      ["2026-12-17", longTrips.map((trip) => trip.title)],
      ["2026-12-18", []],
    ]) {
      await page.click(number(date));
      await expectDay(date, expectedTitles);
      if (date === "2026-12-13") {
        const continued = await dayStyle(date);
        assert.equal((await dayActionText(date)).trim(), "13");
        assert.notEqual(continued.markerGap, null);
        expectNumeralCircle(continued, unselectedPeak.numberFill);
      }
      if (!expectedTitles.length)
        assert.match(
          await page.$eval(dialog, (panel) => panel.textContent),
          /No hay eventos/,
        );
      await close();
    }

    await clickText("Mostrar filtros avanzados");
    await clickText("Semana");
    await page.waitForSelector(`${week} ${overflow}`);
    await clickText("Nombre + detalle");
    const compactWeek = await weekLayout();
    assert.ok(
      compactWeek.height < 220,
      `Altura semanal: ${compactWeek.height}px`,
    );
    assert.equal(compactWeek.documentWidth, width);
    assert.equal(compactWeek.multiDaySegments, 0);
    assert.ok(compactWeek.fitsColumns, "Las fichas quedan dentro de su día");
    assert.ok(compactWeek.rows.every(({ count }) => count <= 3));
    assert.equal(
      compactWeek.rows.find(({ date }) => date === peakDate).count,
      3,
    );
    assert.equal(
      compactWeek.rows.find(({ date }) => date === followingDate).count,
      0,
    );
    assert.match(
      await page.$eval(overflow, (link) => link.textContent),
      /\+47 más/,
    );
    assert.match(await dayAccessibility(peakDate), /\b49\s+salidas/);
    assert.match(await dayAccessibility(followingDate), /\b48\s+en\s+curso/);
    assert.ok(await page.$(ongoing(followingDate)));
    assert.ok(
      await page.$eval(
        `${week} [data-calendar-trip-id="${booking.id}"]`,
        (card, title, detail) =>
          [...card.querySelectorAll("span")].some((span) => {
            const { textOverflow, whiteSpace } = getComputedStyle(span);
            return (
              span.textContent.includes(title) &&
              span.textContent.includes(detail) &&
              textOverflow === "ellipsis" &&
              whiteSpace === "nowrap" &&
              span.clientWidth > 0 &&
              span.scrollWidth > span.clientWidth
            );
          }),
        booking.title,
        booking.extendedProps.details,
      ),
      "El nombre largo y el detalle se truncan en una línea",
    );

    await activate(overflow);
    await expectDay(peakDate, expectedPeakTitles);
    assert.equal(await page.$(".fc-more-popover"), null);
    await waitForFocus(closeButton);
    await expectPanelHeaderVisible();
    const openedWeek = await weekLayout();
    assert.ok(openedWeek.fitsColumns);
    assert.ok(openedWeek.rows.every(({ count }) => count <= 3));
    if (width >= 1280) {
      await expectInlinePanel(width, true);
      const listHeight = await page.$eval(
        dialog,
        (panel) =>
          panel.clientHeight -
          panel.querySelector("header").getBoundingClientRect().height,
      );
      assert.ok(
        listHeight >= 220,
        `Alto disponible para las fichas del panel semanal: ${listHeight}px`,
      );
    }
    if (width < 1280) await close();
    await clickText("Solo nombre");
    if (width >= 1280) {
      assert.ok(
        await page.$eval(dialog, (panel) => {
          panel.scrollTop = panel.scrollHeight;
          return panel.scrollTop > 0;
        }),
      );
    }
    await selectCard(booking, bookingLabel);
    await expectDay(peakDate, expectedPeakTitles);
    await expectSelected(booking.title);
    assert.ok(
      await visibleBelowPanelHeader(`${selected} h3`),
      "La ficha enfocada queda visible debajo del encabezado fijo",
    );
    await page.keyboard.press("Tab");
    const selectedLink = `${selected} a[href="/bookings/services/fixture-1"]`;
    await waitForFocus(selectedLink);
    assert.ok(await visibleBelowPanelHeader(selectedLink));
    await expectPanelHeaderVisible();
    await close();

    const returnDate = booking.extendedProps.returnDate;
    const afterReturn = "2026-12-18";
    await clickText("siguiente");
    await page.waitForSelector(`${week} ${ongoing(returnDate)}`);
    assert.equal(await page.$(`${week} .fc-daygrid-event`), null);
    assert.equal(await page.$(ongoing(afterReturn)), null);
    await activate(number(returnDate));
    await expectDay(
      returnDate,
      longTrips.map((trip) => trip.title),
    );
    await moveDay(nextDay, afterReturn, []);
    await close();

    await clickText("anterior");
    await page.waitForSelector(`${week} ${cell(today)}`);
    await clickText("Día");
    await clickVisible(`.fc-dayGridDay-view ${number(today)}[data-navlink]`);
    await expectDay(today, []);
    await moveDay(nextDay, peakDate, expectedPeakTitles);
    await page.waitForSelector(`.fc-dayGridDay-view ${cell(peakDate)}`);
    assert.equal(
      await page.$$eval(
        ".fc-dayGridDay-view .fc-daygrid-event",
        (events) => events.length,
      ),
      expectedPeakTitles.length,
    );
    await close();
    if (width >= 1280) {
      await waitForFocus(number(peakDate));
      const dateAboveViewport = await page.$eval(number(peakDate), (date) => {
        window.scrollTo({
          top: document.documentElement.scrollHeight,
          behavior: "instant",
        });
        return date.getBoundingClientRect().bottom < 0;
      });
      assert.ok(
        dateAboveViewport,
        "La fecha enfocada queda por encima del viewport en el Día cargado",
      );
      await page.keyboard.press("Enter");
      await expectDay(peakDate, expectedPeakTitles);
      await waitForFocus(closeButton);
      await expectPanelHeaderVisible();
      await close();
    }

    await clickText("Semana");
    await page.waitForSelector(week);
    await clickText("siguiente");
    await clickText("siguiente");
    await page.waitForSelector(`${week} ${cell(service.start)}`);
    await clickText("Servicios");
    await selectCard(service, "Ver detalle del servicio");
    await expectDay(service.start, [service.title]);
    await expectSelected(service.title);
    assert.equal((await weekLayout()).multiDaySegments, 0);
    await followSelectedLink(
      "/bookings/services/fixture-service",
      /Abrir reserva/,
    );
    assert.match(await dayAccessibility("2026-12-23"), /\b1\s+en\s+curso/);
    await activate(number("2026-12-23"));
    await expectDay("2026-12-23", [service.title]);
    await close();

    await clickText("Reservas");
    await page.select("select", "groups");
    await selectCard(group, "Ver detalle del grupal", "Space");
    await expectDay(group.start, [group.title]);
    await expectSelected(group.title);
    assert.equal((await weekLayout()).multiDaySegments, 0);
    await followSelectedLink("/groups/301", /Abrir grupal/);
    await page.select("select", "standard");
    await clickText("Mes");
    await clickText("Ocultar filtros avanzados");
    // On mobile the visual viewport can still be moving after the filters
    // collapse, even when the calendar's layout coordinates are stable.
    await page.waitForFunction(() => (window.visualViewport?.offsetTop ?? 0) === 0);
    await clickVisible(`.fc-dayGridMonth-view ${overflow}`);
    await expectDay(peakDate, expectedPeakTitles);
    await close();

    await clickText("siguiente");
    await page.waitForSelector(cell("2027-01-04"));
    assert.equal(await page.$(dialog), null);
    await activate(number("2027-01-01"));
    await expectDay("2027-01-01", [nextMonthTrip.title]);
    await moveDay(previousDay, "2026-12-31", [nextMonthTrip.title]);
    await page.waitForSelector(cell("2026-12-31"));
    await moveDay(nextDay, "2027-01-01", [nextMonthTrip.title]);
    await page.waitForSelector(cell("2027-01-01"));
    await close();
    await page.click(number("2027-01-04"));
    await expectDay("2027-01-04", [nextMonthTrip.title]);
    await close();
    await page.click(number("2027-01-05"));
    await expectDay("2027-01-05", []);
    await close();
    await clickText("siguiente");
    await page.waitForSelector(cell("2027-02-01"));
    const empty = await metrics();
    assert.equal(empty.eventSegments, 0);
    assert.equal(empty.weekHeights.length, 4);
    assert.ok(empty.height < 620, `Altura del mes vacío: ${empty.height}px`);
    console.log("Febrero vacío", width, empty);

    await clickText("anterior");
    await clickText("anterior");
    await page.waitForSelector(cell(peakDate));
    await clickText("Mostrar filtros avanzados");
    await clickText("Pago");
    await page.waitForFunction(
      (selector) =>
        document.querySelector(selector)?.textContent.includes("3 salidas"),
      {},
      number(peakDate),
    );
    assert.equal(await page.$(dialog), null);
    await page.click(number(peakDate));
    await expectDay(peakDate, [
      longTrips[0].title,
      longTrips[1].title,
      singleDay.title,
    ]);
    assert.equal(requests.at(-1)?.get("clientStatus"), "Pago");
    await close();

    const activeDate = "2026-12-13";
    await page.$$eval(
      "input[type=date]",
      (inputs, value) => {
        const setValue = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        ).set;
        for (const input of inputs) {
          setValue.call(input, value);
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new Event("change", { bubbles: true }));
        }
      },
      activeDate,
    );
    await page.click(number(activeDate));
    await expectDay(
      activeDate,
      longTrips.slice(0, 2).map((trip) => trip.title),
    );
    assert.equal(requests.at(-1)?.get("from"), activeDate);
    assert.equal(requests.at(-1)?.get("to"), activeDate);
    await close();
    assert.match(await dayAccessibility(activeDate), /\b2\s+en\s+curso/);
  }

  assert.deepEqual(unexpectedRequests, []);
  assert.deepEqual(browserErrors, []);
  console.log("Calendario verificado con API ficticia.");
} catch (error) {
  if (browserErrors.length)
    console.error("Errores del navegador", browserErrors);
  if (unexpectedRequests.length)
    console.error("Solicitudes inesperadas", unexpectedRequests);
  throw error;
} finally {
  await browser.close();
}
