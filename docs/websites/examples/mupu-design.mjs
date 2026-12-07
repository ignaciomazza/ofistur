/** Editorial composition, independent of the renderer. Assets belong to the local Mupu demo. */
export function createMupuDesign({ assets, pageIds = {} }) {
  const ink = "#193b3e",
    muted = "#526669",
    paper = "#faf9f5",
    red = "#b53631";
  const id = () => `el_${crypto.randomUUID()}`;
  const box = (label, children, layout = {}, appearance = {}) => ({
    id: id(),
    type: "container",
    label,
    anchor: null,
    children,
    layout: {
      flow: "column",
      columns: 2,
      gap: 20,
      padding: 0,
      maxWidth: null,
      align: "stretch",
      selfAlign: "center",
      ...layout,
      mobile: { flow: "column", columns: 1, ...layout.mobile },
    },
    appearance: {
      background: null,
      color: null,
      radius: 0,
      fontSize: null,
      textAlign: "left",
      ...appearance,
    },
  });
  const text = (
    label,
    content,
    {
      tag = "p",
      size = 16,
      mobile = size,
      color = null,
      width = null,
      serif = false,
      weight = 400,
      line = 1.65,
    } = {},
  ) => ({
    ...box(label, [], { maxWidth: width, selfAlign: "start" }),
    type: "text",
    tag,
    text: content,
    appearance: {
      background: null,
      color,
      radius: 0,
      fontSize: size,
      fontFamily: serif ? "serif" : "sans",
      fontWeight: weight,
      lineHeight: line,
      textAlign: "left",
      mobile: { fontSize: mobile, lineHeight: line, textAlign: "left" },
    },
    children: undefined,
  });
  const title = (label, content, tag = "h2", size = 44, mobile = 34) =>
    text(label, content, {
      tag,
      size,
      mobile,
      serif: true,
      line: 1.12,
      width: 820,
    });
  const eyebrow = (label, content, color = red) =>
    text(label, content, {
      size: 12,
      mobile: 11,
      color,
      weight: 600,
      line: 1.4,
    });
  const button = (label, href, plain = false, light = false) => ({
    ...box(label, [], { selfAlign: "start" }),
    type: "button",
    text: label,
    href,
    children: undefined,
    appearance: {
      background: plain ? "#00000000" : light ? paper : red,
      color: light || plain ? ink : "#ffffff",
      radius: 3,
      fontSize: 14,
      textAlign: "left",
      fontWeight: 500,
      mobile: { fontSize: 13, lineHeight: 1.4, textAlign: "left" },
    },
  });
  const image = (label, key, alt, height = 320, href) => ({
    ...box(label, [], { height, mobile: { height: 240 } }),
    type: "image",
    assetId: assets[key],
    alt,
    fit: "cover",
    href,
    children: undefined,
  });
  const section = (label, children, extra = {}, appearance = {}) =>
    box(
      label,
      children,
      {
        padding: 64,
        gap: 28,
        maxWidth: 1200,
        mobile: { padding: 24, gap: 24 },
        ...extra,
      },
      appearance,
    );
  const wa = (message) =>
    `https://wa.me/5491134224808?text=${encodeURIComponent(message)}`;
  const nav = () => [
    button("Viajes", "/viajes", true),
    button("Somos Mupu", "/la-agencia", true),
    button("Consultar", "/contacto"),
  ];
  const linkedLogo = image(
    "Logo de Mupu · volver al inicio",
    "logo",
    "Mupu Viajes · Inicio",
    56,
    "/",
  );
  linkedLogo.fit = "cover";
  linkedLogo.layout = {
    ...linkedLogo.layout,
    width: 160,
    selfAlign: "start",
    mobile: { flow: "column", columns: 1, width: 130, height: 44 },
  };
  const header = section(
    "Cabecera compartida",
    [
      linkedLogo,
      box("Navegación principal", nav(), {
        flow: "grid",
        columns: 3,
        width: 440,
        gap: 4,
        align: "center",
        mobile: { flow: "grid", columns: 3, width: null, gap: 4 },
      }),
    ],
    {
      flow: "row",
      align: "center",
      padding: 20,
      gap: 24,
      mobile: {
        padding: 16,
        gap: 8,
        flow: "column",
        columns: 1,
        align: "start",
      },
    },
  );
  const footer = box(
    "Pie compartido",
    [
      section(
        "Información del pie",
        [
          box("La marca", [
            title("Mupu en el pie", "Mupu Viajes", "h3", 32, 28),
            text(
              "Mensaje del pie",
              "Te acompañamos a elegir tu próximo destino.",
              { size: 14, color: muted },
            ),
          ]),
          box(
            "Enlaces del pie",
            [
              button("Inicio", "/", true),
              button("Viajes", "/viajes", true),
              button("Somos Mupu", "/la-agencia", true),
              button("Contacto", "/contacto", true),
            ],
            {
              flow: "grid",
              columns: 2,
              gap: 4,
              mobile: { flow: "grid", columns: 2 },
            },
          ),
        ],
        { flow: "grid", columns: 2, padding: 40, mobile: { padding: 24 } },
      ),
    ],
    {},
    { background: "#f0eee8" },
  );
  const contact = () =>
    box(
      "Una conversación para empezar",
      [
        section("Contenido de consulta", [
          eyebrow("Antetítulo de consulta", "CONTANOS TU IDEA", "#e6ceaa"),
          title(
            "Título de consulta",
            "Tu próximo viaje empieza\ncon una charla.",
            "h2",
            46,
            34,
          ),
          text(
            "Cómo consultar",
            "No hace falta que tengas todo decidido. Nuestro equipo te ayuda a encontrar destinos, fechas y alternativas.",
            { width: 650, size: 16, mobile: 15 },
          ),
          button("Hablemos de tu viaje →", "/contacto", false, true),
        ]),
      ],
      {},
      { background: ink, color: "#ffffff" },
    );
  const steps = () =>
    section("Así armamos tu viaje", [
      eyebrow("Asesoramiento", "DEL PRIMER MENSAJE AL PRÓXIMO DESTINO"),
      title("Título del acompañamiento", "Un viaje tuyo. Un equipo cerca."),
      box(
        "Tres pasos",
        [
          [
            "01",
            "Te escuchamos",
            "Nos contás con quién viajás, cuándo y qué te gustaría vivir.",
          ],
          [
            "02",
            "Lo pensamos juntos",
            "Conversamos sobre destinos y alternativas para armar tu propuesta.",
          ],
          [
            "03",
            "Afinamos los detalles",
            "Un vendedor confirma servicios, disponibilidad y cotización con vos.",
          ],
        ].map(([n, heading, copy]) =>
          box(`Paso ${n}`, [
            eyebrow(`Número ${n}`, n),
            title(`Paso: ${heading}`, heading, "h3", 26, 25),
            text(`Detalle: ${heading}`, copy, { size: 14, color: muted }),
          ]),
        ),
        { flow: "grid", columns: 3, gap: 36, mobile: { gap: 30 } },
      ),
    ]);
  const trips = [
    {
      slug: "patagonia",
      name: "Patagonia",
      region: "ARGENTINA · NATURALEZA",
      asset: "mountains",
      alt: "Montañas nevadas de la Patagonia al atardecer",
      summary: "Lagos, montañas y paisajes que invitan a bajar el ritmo.",
      detail:
        "Pensá en caminatas junto a los lagos, pueblos entre montañas y tiempo para disfrutar del paisaje. Conversamos sobre qué parte de la Patagonia te gustaría conocer y cómo preferís recorrerla.",
      inspiration: "Naturaleza, recorridos panorámicos y tiempo al aire libre.",
    },
    {
      slug: "iguazu",
      name: "Iguazú",
      region: "ARGENTINA · ESCAPADAS",
      asset: "iguazu",
      alt: "Las cataratas del Iguazú rodeadas de selva",
      summary: "La fuerza de las cataratas. La calma de estar en otro lugar.",
      detail:
        "Un viaje para acercarte a las cataratas y descubrir la selva misionera. El equipo te ayuda a definir el ritmo, la estadía y las experiencias que te gustaría sumar.",
      inspiration: "Pasarelas, selva y miradores para disfrutar a tu ritmo.",
    },
    {
      slug: "italia",
      name: "Italia",
      region: "EUROPA · CULTURA",
      asset: "italia",
      alt: "Un pueblo costero de Italia junto al mar",
      summary: "Pueblos, historia y sabores que merecen su propio recorrido.",
      detail:
        "De las grandes ciudades a los pueblos junto al mar, Italia tiene muchos viajes posibles. Contanos qué lugares te entusiasman y armemos un recorrido que tenga sentido para vos.",
      inspiration: "Ciudades, costa y gastronomía para combinar a tu manera.",
    },
  ];
  const tripCard = (trip) =>
    box(
      `Destino destacado · ${trip.name}`,
      [
        image(
          `Foto · ${trip.name}`,
          trip.asset,
          trip.alt,
          300,
          `/viajes/${trip.slug}`,
        ),
        eyebrow(`Región · ${trip.name}`, trip.region),
        title(`Nombre · ${trip.name}`, trip.name, "h3", 34, 30),
        text(`Resumen · ${trip.name}`, trip.summary, {
          size: 15,
          color: muted,
        }),
        button(`Explorar ${trip.name} →`, `/viajes/${trip.slug}`, true),
      ],
      { gap: 14 },
    );
  const hero = box(
    "Portada de Mupu",
    [
      section(
        "Contenido de portada",
        [
          eyebrow("Marca en portada", "MUPU VIAJES", "#ffffff"),
          title("Título de portada", "El mundo,\na tu manera.", "h1", 78, 48),
          text(
            "Presentación",
            "Elegí qué te inspira. Te acompañamos a convertirlo en tu próximo viaje.",
            { width: 480, size: 17, mobile: 15, line: 1.6 },
          ),
          button("Explorar destinos →", "/viajes", false, true),
        ],
        {
          minHeight: 540,
          gap: 24,
          mobile: { padding: 24, minHeight: 450, gap: 22 },
        },
      ),
    ],
    {},
    { background: ink, color: "#ffffff" },
  );
  hero.backgroundImage = {
    assetId: assets.mountains,
    fit: "cover",
    position: { x: 50, y: 55 },
    mobile: { fit: "cover", position: { x: 60, y: 50 } },
    overlay: { color: "#102d32", opacity: 54 },
  };
  const story = (onAgencyPage = false) =>
    box(
      "Conocer Mupu",
      [
        section(
          "Un equipo que viaja con vos",
          [
            image(
              "Paisaje del norte argentino",
              "norte",
              "Formaciones rocosas del norte argentino",
              380,
            ),
            box(
              "Nuestra manera de acompañarte",
              [
                eyebrow("La agencia", "SOMOS MUPU"),
                title(
                  "Título institucional",
                  "Tu viaje empieza\ncon alguien que te escucha.",
                ),
                text(
                  "Presentación institucional",
                  "Detrás de cada propuesta hay una conversación. Nos tomamos el tiempo de escuchar qué buscás para ayudarte a elegir y planificar.",
                  { size: 15, color: muted },
                ),
                button(
                  onAgencyPage ? "Hablemos de tu viaje →" : "Conocé Mupu →",
                  onAgencyPage ? "/contacto" : "/la-agencia",
                  true,
                ),
              ],
              { gap: 20, padding: 20, mobile: { padding: 0 } },
            ),
          ],
          { flow: "grid", columns: 2, align: "center", gap: 48 },
        ),
      ],
      {},
      { background: "#f0eee8" },
    );
  const intro = (label, heading, description) =>
    section(label, [
      eyebrow(`${label} · antetítulo`, "MUPU VIAJES"),
      title(`${label} · título`, heading, "h1", 64, 42),
      text(`${label} · descripción`, description, {
        width: 700,
        size: 16,
        color: muted,
      }),
    ]);
  const pages = [];
  const page = (path, heading, elements) =>
    pages.push({
      id: pageIds[path] ?? `pg_${crypto.randomUUID()}`,
      path,
      title: heading,
      elements,
    });
  page("/", "Inicio", [
    hero,
    section("Destinos para inspirarte", [
      eyebrow("Destacados", "UN LUGAR PARA CADA IDEA"),
      title("Título de destacados", "¿Adónde te gustaría ir?"),
      text(
        "Descripción de destacados",
        "Empezá por un destino. Los detalles los pensamos juntos.",
        { color: muted },
      ),
      box("Destinos destacados", trips.slice(0, 2).map(tripCard), {
        flow: "grid",
        columns: 2,
        gap: 32,
      }),
      button("Ver todos los destinos →", "/viajes", true),
    ]),
    story(),
    steps(),
    contact(),
  ]);
  page("/viajes", "Viajes", [
    intro(
      "Introducción a los viajes",
      "Un mundo por descubrir.",
      "Ideas para empezar a imaginar tu próximo viaje. Elegí un destino y conversá con el equipo para darle forma.",
    ),
    ...trips.map((trip, index) =>
      section(
        `Propuesta · ${trip.name}`,
        [
          image(
            `Imagen de ${trip.name}`,
            trip.asset,
            trip.alt,
            340,
            `/viajes/${trip.slug}`,
          ),
          box(
            `Presentación de ${trip.name}`,
            [
              eyebrow(
                `Categoría de ${trip.name}`,
                `0${index + 1} / ${trip.region}`,
              ),
              title(`Título de ${trip.name}`, trip.name),
              text(`Descripción de ${trip.name}`, trip.summary, {
                color: muted,
              }),
              text(
                `Modalidad de ${trip.name}`,
                "Fechas y cotización a consultar.",
                { size: 13, color: muted },
              ),
              button(`Conocer ${trip.name} →`, `/viajes/${trip.slug}`),
            ],
            { gap: 20 },
          ),
        ],
        {
          flow: "grid",
          columns: 2,
          align: "center",
          gap: 48,
          padding: 40,
          mobile: { padding: 24, gap: 24 },
        },
      ),
    ),
    section(
      "Información de las propuestas",
      [
        text(
          "Aclaración de propuestas",
          "Las propuestas son ideas de viaje, con imágenes ilustrativas. Fechas, servicios y cotización se confirman con un vendedor.",
          { size: 13, color: muted },
        ),
      ],
      { padding: 32 },
    ),
    contact(),
  ]);
  page("/la-agencia", "Somos Mupu", [
    intro(
      "Presentación de la agencia",
      "Un equipo que viaja con vos.",
      "Escuchamos tus ideas y te acompañamos a elegir los detalles de tu próximo viaje.",
    ),
    story(true),
    steps(),
    contact(),
  ]);
  const firstContact = section(
    "Canales de consulta",
    [
      box("Asesoramiento en línea", [
        eyebrow("Contacto en línea", "CONVERSÁ CON EL EQUIPO"),
        title("WhatsApp", "Empecemos por tu idea.", "h2", 38, 32),
        text(
          "Qué contar al vendedor",
          "Destino, fecha aproximada y cantidad de personas. Si todavía no lo sabés, también podemos ayudarte a elegir.",
          { size: 15, color: muted },
        ),
        button(
          "Consultar por WhatsApp →",
          wa("Hola Mupu, quiero empezar a planificar mi próximo viaje."),
        ),
        button("Otra línea de atención →", "https://wa.me/5491159701234", true),
        text("Correo", "info@mupuviajes.com.ar", { size: 15, color: muted }),
      ]),
      box("Visitanos", [
        eyebrow("Ubicación", "TAMBIÉN NOS ENCONTRÁS ACÁ"),
        title("Nuestra oficina", "Una charla en persona.", "h2", 38, 32),
        text("Dirección", "Domingo F. Sarmiento 1355 · Local 1", { size: 16 }),
        text("Horario de atención", "Lunes a viernes\n10 a 13 h y 15 a 18 h", {
          size: 15,
          color: muted,
        }),
        text(
          "Datos para consultar",
          "Podés escribirnos antes de acercarte para coordinar tu consulta.",
          { size: 14, color: muted },
        ),
      ]),
    ],
    { flow: "grid", columns: 2, gap: 64 },
  );
  firstContact.anchor = "consultas";
  page("/contacto", "Contacto", [
    intro(
      "Presentación de contacto",
      "¿Qué viaje tenés en mente?",
      "Contanos tu idea. Un vendedor de Mupu te acompaña a encontrar la propuesta que mejor se ajuste a lo que buscás.",
    ),
    firstContact,
  ]);
  // Preserve existing deep links from previous local revisions.
  const agencyContact = contact();
  agencyContact.anchor = "consultas";
  pages.find((p) => p.path === "/la-agencia").elements[3] = agencyContact;
  for (const trip of trips) {
    const content = section(
      `Información de ${trip.name}`,
      [
        box("Lo que podés imaginar", [
          eyebrow("Inspiración", "PARA EMPEZAR A IMAGINAR"),
          title(
            `Inspiración para ${trip.name}`,
            "Un recorrido a tu medida.",
            "h2",
            38,
            32,
          ),
          text(`Idea de viaje a ${trip.name}`, trip.detail, { color: muted }),
          text(`Experiencias en ${trip.name}`, trip.inspiration, { size: 15 }),
        ]),
        box("Antes de cotizar", [
          eyebrow("Información para consultar", "LO DEFINIMOS CON VOS"),
          title(
            "Datos de la propuesta",
            "Del destino a los detalles.",
            "h2",
            34,
            30,
          ),
          text("Fechas", "Fechas y duración · A coordinar con el equipo.", {
            size: 15,
          }),
          text(
            "Servicios",
            "Servicios y alojamiento · Según la propuesta acordada.",
            { size: 15 },
          ),
          text(
            "Tarifa",
            "Cotización · Consultá las alternativas disponibles.",
            { size: 15 },
          ),
          text(
            "Aclaración comercial",
            "Idea de viaje con imagen ilustrativa. La disponibilidad, los servicios incluidos y el precio se confirman antes de reservar.",
            { size: 13, color: muted },
          ),
        ]),
      ],
      { flow: "grid", columns: 2, gap: 64 },
    );
    page(`/viajes/${trip.slug}`, trip.name, [
      section(
        `Portada de ${trip.name}`,
        [
          button("← Todos los destinos", "/viajes", true),
          eyebrow(`Región de ${trip.name}`, trip.region),
          title(`Nombre del destino ${trip.name}`, trip.name, "h1", 72, 48),
          text(`Resumen del viaje ${trip.name}`, trip.summary, {
            width: 700,
            size: 18,
            mobile: 16,
            color: muted,
          }),
          button(
            "Consultar este viaje →",
            wa(
              `Hola Mupu, me interesa viajar a ${trip.name}. Quisiera consultar fechas y cotización.`,
            ),
          ),
          image(`Portada de ${trip.name}`, trip.asset, trip.alt, 420),
        ],
        { gap: 24 },
      ),
      content,
      box(
        `Consultar por ${trip.name}`,
        [
          section(`Mensaje para ${trip.name}`, [
            eyebrow(
              "Consulta personalizada",
              "PENSEMOS TU PRÓXIMO VIAJE",
              "#e6ceaa",
            ),
            title(`Invitación a ${trip.name}`, `¿Nos vamos a ${trip.name}?`),
            text(
              "Orientación de consulta",
              "Contanos cuándo te gustaría viajar y cuántas personas son. Te ayudamos a encontrar las alternativas.",
              { width: 640, size: 15 },
            ),
            button(
              `Consultar por ${trip.name} →`,
              wa(
                `Hola Mupu, me interesa viajar a ${trip.name}. Quisiera consultar fechas y cotización.`,
              ),
              false,
              true,
            ),
          ]),
        ],
        {},
        { background: ink, color: "#ffffff" },
      ),
    ]);
  }
  // Remove helper-only undefined keys before passing the strict document schema.
  return JSON.parse(
    JSON.stringify({
      schemaVersion: 1,
      name: "Mupu Viajes",
      theme: { background: paper, color: ink, accent: red, font: "sans" },
      pages,
      shared: { header: [header], footer: [footer] },
    }),
  );
}
