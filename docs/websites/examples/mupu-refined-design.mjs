/** Historical editorial composition (4 Nov 2026), before connected packages.
 * Do not use to replace the current local Mupu document. The live design uses
 * src/lib/web-packages/templates.ts and independent package records/revisions.
 */
export function createMupuDesign({ assets, pageIds = {} }) {
  const ink = "#203b3a",
    muted = "#52615e",
    paper = "#fbfaf7",
    red = "#a52e2a",
    cream = "#efede5",
    border = { border: { width: 1, color: "#ddd9cf" } };
  const box = (label, children, layout = {}, appearance = {}) => ({
    id: `el_${crypto.randomUUID()}`,
    type: "container",
    label,
    anchor: null,
    children,
    layout: {
      flow: "column",
      columns: 2,
      gap: 16,
      padding: 0,
      maxWidth: null,
      align: "stretch",
      selfAlign: "center",
      ...layout,
      mobile: { flow: "column", columns: 1, width: null, ...layout.mobile },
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
    value,
    size = 16,
    color = null,
    tag = "p",
    mobile = size,
  ) => ({
    ...box(label, [], { selfAlign: "start" }),
    type: "text",
    text: value,
    tag,
    children: undefined,
    appearance: {
      background: null,
      color,
      radius: 0,
      fontSize: size,
      fontFamily: tag === "p" ? "sans" : "serif",
      fontWeight: 400,
      lineHeight: tag === "p" ? 1.65 : 1.1,
      textAlign: "left",
      mobile: {
        fontSize: mobile,
        lineHeight: tag === "p" ? 1.65 : 1.12,
        textAlign: "left",
      },
    },
  });
  const title = (label, value, size = 46, mobile = 34, tag = "h2") =>
    text(label, value, size, null, tag, mobile);
  const small = (label, value, color = red) => {
    const node = text(label, value, 12, color, "p", 11);
    node.appearance.fontWeight = 600;
    return node;
  };
  const button = (label, href, variant = "solid", light = false) => ({
    ...box(label, [], { selfAlign: "start" }),
    type: "button",
    text: label,
    href,
    variant,
    children: undefined,
    appearance: {
      background: light && variant === "solid" ? paper : red,
      color: light
        ? variant === "solid"
          ? ink
          : paper
        : variant === "solid"
          ? "#ffffff"
          : ink,
      radius: 3,
      fontSize: 14,
      fontWeight: 500,
      textAlign: "left",
      mobile: { fontSize: 13, lineHeight: 1.4, textAlign: "left" },
    },
  });
  const image = (label, key, alt, height = 360, href) => ({
    ...box(label, [], { height, mobile: { height: 260 } }),
    type: "image",
    assetId: assets[key],
    alt,
    fit: "cover",
    href,
    children: undefined,
  });
  const section = (label, children, layout = {}, appearance = {}) =>
    box(
      label,
      children,
      {
        padding: 48,
        gap: 28,
        maxWidth: 1200,
        stackOnTablet: layout.flow === "grid" && layout.columns === 2,
        mobile: { padding: 24, gap: 22 },
        ...layout,
      },
      appearance,
    );
  const wash = (label, content, color = cream) =>
    box(label, [content], {}, { background: color });
  const wa = (message) =>
    `https://wa.me/5491134224808?text=${encodeURIComponent(message)}`;
  const maps = "https://maps.app.goo.gl/iJpaicS1sQtQm93u8",
    email = "mailto:info@mupuviajes.com.ar",
    phone = "tel:+5491134224808";
  const inquiry = (name) =>
    wa(
      `Hola Mupu, me interesa viajar a ${name}. Quisiera consultar fechas, servicios y cotización.`,
    );
  const monogram = Boolean(assets.monogram);
  const logo = image(
    monogram
      ? "M de Mupu · volver al inicio"
      : "Logo de Mupu · volver al inicio",
    monogram ? "monogram" : "logo",
    "Mupu Viajes · Inicio",
    monogram ? 48 : 58,
    "/",
  );
  logo.fit = monogram ? "contain" : "cover";
  logo.layout = {
    ...logo.layout,
    width: monogram ? 56 : 166,
    height: monogram ? 48 : 58,
    selfAlign: "start",
    mobile: {
      flow: "column",
      columns: 1,
      width: monogram ? 48 : 130,
      height: monogram ? 44 : 46,
    },
  };
  const header = section(
    "Cabecera compartida",
    [
      logo,
      box(
        "Navegación",
        [
          button("Destinos", "/viajes", "text"),
          button("Somos Mupu", "/la-agencia", "text"),
          button("Consultar", "/contacto"),
        ],
        {
          flow: "grid",
          columns: 3,
          width: 420,
          selfAlign: "end",
          gap: 16,
          align: "center",
          mobile: { flow: "column", columns: 1, width: 100, gap: 8 },
        },
      ),
    ],
    {
      flow: "row",
      padding: 18,
      gap: 24,
      align: "center",
      mobile: { flow: "row", columns: 1, padding: 16, gap: 16 },
    },
  );
  header.children[1].mobileMenu = true;
  const footer = wash(
    "Pie de página",
    section(
      "Contenido del pie",
      [
        box(
          "Agencia y contacto",
          [
            box("Marca y dirección", [
              title("Mupu al pie", "Mupu Viajes", 34, 30, "h3"),
              text(
                "Mensaje del pie",
                "Tu viaje, con un equipo cerca.",
                14,
                muted,
              ),
              text(
                "Dirección del pie",
                "Domingo F. Sarmiento 1355 · Local 1\nSan Miguel, Buenos Aires",
                13,
                muted,
              ),
              button("Cómo llegar ↗", maps, "text"),
            ]),
            box(
              "Navegación del pie",
              [
                small("Secciones", "EXPLORÁ MUPU"),
                button("Todos los destinos", "/viajes", "text"),
                button("Somos Mupu", "/la-agencia", "text"),
                button("Contacto", "/contacto", "text"),
              ],
              { gap: 2 },
            ),
            box(
              "Contacto del pie",
              [
                small("Hablemos", "ESTAMOS PARA ESCUCHARTE"),
                button("+54 9 11 3422 4808", phone, "text"),
                button("info@mupuviajes.com.ar", email, "text"),
                text(
                  "Horario del pie",
                  "Lunes a viernes\n10 a 13 h · 15 a 18 h",
                  13,
                  muted,
                ),
                button(
                  "Instagram ↗",
                  "https://www.instagram.com/mupuviajesturismo/",
                  "text",
                ),
              ],
              { gap: 2 },
            ),
          ],
          { flow: "grid", columns: 3, gap: 32, mobile: { gap: 28 } },
        ),
        box(
          "Cierre del pie",
          [
            text(
              "Cierre",
              "Viajes que empiezan con una conversación.",
              12,
              muted,
            ),
          ],
          { padding: 0 },
        ),
      ],
      { gap: 32 },
    ),
  );
  const contact = (
    heading = "Ese viaje que tenés en mente.\nEmpecemos a hacerlo posible.",
  ) =>
    wash(
      "Una invitación a conversar",
      section(
        "Contenido de consulta",
        [
          small("Antetítulo de consulta", "TU PRÓXIMO VIAJE", "#dbc8a2"),
          title("Título de consulta", heading, 48, 34),
          text(
            "Orientación de consulta",
            "Contanos cuándo, con quién y cómo te gustaría viajar. El resto lo pensamos juntos.",
            16,
          ),
          button("Planear mi viaje →", "/contacto", "solid", true),
        ],
        { padding: 56, gap: 24, mobile: { padding: 28, gap: 22 } },
        { color: "#ffffff" },
      ),
      ink,
    );
  const trips = [
    {
      slug: "patagonia",
      name: "Patagonia",
      region: "ARGENTINA",
      mood: "Lagos, montañas y aire nuevo.",
      key: "patagonia",
      alt: "Lagos y montañas de la Patagonia",
      description:
        "Despertarte frente a un lago. Salir a caminar sin apuro. Elegir el próximo mirador. La Patagonia tiene muchos recorridos posibles: armemos el que se parece a vos.",
      ideas: [
        [
          "Paisajes para detenerse",
          "Lagos, bosques y rutas panorámicas para disfrutar del camino.",
        ],
        [
          "A tu ritmo",
          "Una escapada o un recorrido más largo, según tus tiempos.",
        ],
        [
          "Un punto de partida",
          "Definimos juntos qué lugares combinar y dónde alojarte.",
        ],
      ],
    },
    {
      slug: "iguazu",
      name: "Iguazú",
      region: "ARGENTINA",
      mood: "La selva tiene otra forma de sorprenderte.",
      key: "iguazu",
      alt: "Un coatí en el entorno natural de Iguazú",
      description:
        "El sonido del agua, las pasarelas entre la selva y una naturaleza que se siente de cerca. Iguazú es una invitación a salir de la rutina y dejarte sorprender.",
      ideas: [
        [
          "Naturaleza de cerca",
          "Cataratas, selva y miradores como inspiración para tu recorrido.",
        ],
        [
          "Una pausa diferente",
          "Podemos pensar una escapada o combinarla con otros lugares.",
        ],
        [
          "Los detalles, conversados",
          "Acordamos estadía, traslados y actividades según la propuesta.",
        ],
      ],
    },
    {
      slug: "italia",
      name: "Italia",
      region: "EUROPA",
      mood: "Hay lugares que se disfrutan sin apuro.",
      key: "italia",
      alt: "Pueblo de casas de colores en la costa de Italia",
      description:
        "Una mesa al sol, una calle que invita a perderse, un pueblo junto al mar. Italia puede ser un primer viaje o el regreso a ese lugar al que siempre querés volver.",
      ideas: [
        [
          "Más de una Italia",
          "Ciudades, pueblos y costa para combinar según tus intereses.",
        ],
        [
          "Tiempo para disfrutar",
          "Pensamos un recorrido que no sea solo una lista de lugares.",
        ],
        [
          "De la idea al itinerario",
          "Un vendedor te ayuda a ordenar fechas, conexiones y alojamiento.",
        ],
      ],
    },
  ];
  const tripCard = (t, height = 360) =>
    box(
      `Destino · ${t.name}`,
      [
        image(`Foto de ${t.name}`, t.key, t.alt, height, `/viajes/${t.slug}`),
        small(`Región de ${t.name}`, t.region),
        title(`Título de ${t.name}`, t.name, 34, 30, "h3"),
        text(`Idea de ${t.name}`, t.mood, 14, muted),
        button(`Descubrir ${t.name} →`, `/viajes/${t.slug}`, "text"),
      ],
      { gap: 12 },
    );
  const sharedExperience = () =>
    wash(
      "Viajar en compañía",
      section(
        "Experiencias de Mupu",
        [
          image(
            "Viaje compartido de Mupu x Ellas",
            "group",
            "Participantes de una experiencia de Mupu x Ellas frente al mar",
            380,
          ),
          box(
            "Nuestra forma de viajar",
            [
              small("La agencia", "VIAJAR TAMBIÉN ES COMPARTIR"),
              title(
                "Una agencia con personas",
                "Los destinos importan.\nLas personas, más.",
                42,
                33,
              ),
              text(
                "Presentación de Mupu",
                "Somos agentes, guías y viajeros. Nos gusta escuchar las ideas que hay detrás de cada viaje y acompañarte a darles forma.",
                15,
                muted,
              ),
              button(
                "Conocé nuestra historia →",
                "/la-agencia#viajes-compartidos",
                "text",
              ),
              text(
                "Archivo de Mupu",
                "Mupu x Ellas · Una experiencia de nuestra historia.",
                12,
                muted,
              ),
            ],
            { gap: 20 },
          ),
        ],
        { flow: "grid", columns: 2, align: "center", gap: 40 },
      ),
    );
  const hero = wash(
    "Portada de Mupu",
    section(
      "Contenido de portada",
      [
        small("Marca en portada", "MUPU VIAJES", "#ffffff"),
        title(
          "Título de portada",
          "El mundo llama.\nViajá con Mupu.",
          72,
          46,
          "h1",
        ),
        text(
          "Presentación de portada",
          "De una escapada cerca a ese destino que soñás hace años. Lo armamos con vos, de principio a fin.",
          17,
          null,
          "p",
          15,
        ),
        box(
          "Acciones de portada",
          [
            button("Encontrá tu destino →", "/viajes"),
            button("Hablemos de tu viaje", "/contacto", "outline", true),
          ],
          {
            flow: "grid",
            columns: 2,
            width: 460,
            selfAlign: "start",
            gap: 12,
            mobile: { gap: 12 },
          },
        ),
      ],
      {
        minHeight: 580,
        padding: 56,
        gap: 24,
        mobile: { minHeight: 490, padding: 24, gap: 20 },
      },
      { color: "#ffffff" },
    ),
    ink,
  );
  hero.backgroundImage = {
    assetId: assets.patagonia,
    fit: "cover",
    position: { x: 50, y: 62 },
    mobile: { fit: "cover", position: { x: 58, y: 60 } },
    overlay: { color: "#102c2c", opacity: 64 },
  };
  hero.children[0].children[2].layout.maxWidth = 470;
  for (const action of hero.children[0].children[3].children)
    action.layout.mobile.width = 280;
  const pages = [];
  const page = (path, name, elements) =>
    pages.push({
      id: pageIds[path] ?? `pg_${crypto.randomUUID()}`,
      title: name,
      path,
      elements,
    });
  const intro = (label, heading, description) =>
    section(
      label,
      [
        small(`${label}: antetítulo`, "MUPU VIAJES"),
        title(`${label}: título`, heading, 64, 42, "h1"),
        text(`${label}: introducción`, description, 16, muted),
      ],
      { gap: 22 },
    );
  page("/", "Inicio", [
    hero,
    section("Destinos para inspirarte", [
      box(
        "Encabezado de destinos",
        [
          small("Destacados", "TRES IDEAS. MUCHAS FORMAS DE VIAJAR."),
          title("Título de destinos", "¿Por dónde empezamos?"),
          button("Ver todos los destinos →", "/viajes", "text"),
        ],
        { gap: 12 },
      ),
      box(
        "Destinos destacados",
        [tripCard(trips[0], 380), tripCard(trips[2], 380)],
        { flow: "grid", columns: 2, gap: 32 },
      ),
    ]),
    wash(
      "Iguazú destacado",
      section(
        "Una escapada a Iguazú",
        [
          image(
            "Foto destacada de Iguazú",
            "iguazu",
            trips[1].alt,
            360,
            "/viajes/iguazu",
          ),
          box("Contenido destacado de Iguazú", [
            small("La escapada", "IGUAZÚ · ARGENTINA"),
            title(
              "Invitación a Iguazú",
              "Un cambio de aire.\nY de paisaje.",
              44,
              34,
            ),
            text(
              "Descripción destacada de Iguazú",
              "Unos días entre la selva y las cataratas pueden ser el comienzo de una gran historia.",
              16,
              muted,
            ),
            button("Descubrir Iguazú →", "/viajes/iguazu", "text"),
          ]),
        ],
        { flow: "grid", columns: 2, gap: 48, align: "center" },
      ),
    ),
    sharedExperience(),
    contact(),
  ]);
  page("/viajes", "Destinos", [
    intro(
      "Catálogo de destinos",
      "Hay un viaje\nque se parece a vos.",
      "Argentina o un poco más allá. Elegí una idea para empezar y dejá que el equipo te ayude con los detalles.",
    ),
    section(
      "Elegí un destino",
      [
        box(
          "Accesos a destinos",
          trips.map((t) => button(t.name, `#${t.slug}`, "text")),
          {
            flow: "grid",
            columns: 3,
            gap: 16,
            mobile: { flow: "grid", columns: 3 },
          },
        ),
      ],
      { padding: 24, gap: 12 },
      border,
    ),
    ...trips.map((t, i) => {
      const row = section(
        `Propuesta de ${t.name}`,
        [
          image(`Imagen de ${t.name}`, t.key, t.alt, 380, `/viajes/${t.slug}`),
          box(`Resumen de ${t.name}`, [
            small(`Categoría de ${t.name}`, `0${i + 1} / ${t.region}`),
            title(`Nombre de ${t.name}`, t.name, 52, 38),
            text(`Resumen de viaje a ${t.name}`, t.mood, 18, muted, "p", 16),
            text(
              `Información de ${t.name}`,
              "A tu medida · Fechas y cotización a consultar.",
              13,
              muted,
            ),
            button(`Explorar ${t.name} →`, `/viajes/${t.slug}`),
          ]),
        ],
        {
          flow: "grid",
          columns: 2,
          align: "center",
          gap: 48,
          padding: 40,
          mobile: { padding: 24, gap: 24 },
        },
      );
      row.anchor = t.slug;
      return row;
    }),
    section(
      "Información de las propuestas",
      [
        text(
          "Alcance del catálogo",
          "Estas son ideas de viaje con imágenes ilustrativas. Fechas, servicios incluidos y cotización se confirman con un vendedor.",
          13,
          muted,
        ),
      ],
      { padding: 24 },
    ),
    contact("¿Todavía no elegiste destino?\nEmpecemos por lo que te gusta."),
  ]);
  const founders = section("Personas detrás de Mupu", [
    small("El equipo", "PERSONAS CON NOMBRE PROPIO"),
    title("Responsables de Mupu", "Un oficio que se comparte."),
    box(
      "Responsables de la agencia",
      [
        box(
          "Marcelo Zuttarelli",
          [
            image(
              "Foto de Marcelo Zuttarelli",
              "marcelo",
              "Marcelo A. Zuttarelli, fundador de Mupu",
              320,
            ),
            title("Nombre de Marcelo", "Marcelo A. Zuttarelli", 28, 26, "h3"),
            text("Rol de Marcelo", "Fundador y socio gerente", 14, muted),
          ],
          { gap: 12 },
        ),
        box(
          "Agustín Zuttarelli",
          [
            image(
              "Foto de Agustín Zuttarelli",
              "agustin",
              "Agustín Zuttarelli, socio gerente de Mupu",
              320,
            ),
            title("Nombre de Agustín", "Agustín Zuttarelli", 28, 26, "h3"),
            text("Rol de Agustín", "Socio gerente", 14, muted),
          ],
          { gap: 12 },
        ),
      ],
      { flow: "grid", columns: 2, gap: 32, maxWidth: 820, selfAlign: "start" },
    ),
  ]);
  const archive = section("Experiencias compartidas", [
    small("Archivo de la agencia", "EXPERIENCIAS QUE NOS CONECTAN"),
    title(
      "Título del archivo",
      "Los viajes también\nse quedan en las personas.",
    ),
    image(
      "Experiencia Mupu x Ellas",
      "group",
      "Grupo de participantes de Mupu x Ellas frente al mar",
      460,
    ),
    text(
      "Memoria de Mupu x Ellas",
      "Mupu x Ellas forma parte de nuestra historia: una propuesta de mujeres para mujeres, con el viaje como punto de encuentro. Esta foto recuerda una experiencia compartida; las próximas propuestas se consultan con el equipo.",
      15,
      muted,
    ),
  ]);
  archive.anchor = "viajes-compartidos";
  page("/la-agencia", "Somos Mupu", [
    intro(
      "Somos Mupu",
      "Las personas\nhacen el viaje.",
      "Una agencia de agentes, guías y viajeros. Con experiencia para orientarte y ganas de escuchar qué te gustaría vivir.",
    ),
    wash(
      "Nuestra manera de acompañarte",
      section(
        "La mirada de Mupu",
        [
          image(
            "Arena entre las manos",
            "sand",
            "Una mano deja caer arena fina",
            400,
          ),
          box("Lo que valoramos", [
            small("Nuestra mirada", "EL DESTINO ES SOLO EL COMIENZO"),
            title(
              "Nuestra manera de trabajar",
              "Escuchar primero.\nViajar después.",
              44,
              34,
            ),
            text(
              "Presentación institucional",
              "Detrás de una fecha y un lugar hay una idea distinta para cada persona. Por eso preferimos conversar, conocer tus tiempos y pensar alternativas antes de armar una propuesta.",
              16,
              muted,
            ),
            text(
              "Factor humano",
              "La experiencia en turismo y las nuevas miradas del equipo se encuentran en la misma mesa: tu viaje.",
              15,
              muted,
            ),
          ]),
        ],
        { flow: "grid", columns: 2, align: "center", gap: 48 },
      ),
    ),
    founders,
    archive,
    contact(),
  ]);
  const channels = section(
    "Canales de contacto",
    [
      box(
        "Asesoramiento en línea",
        [
          small("Tu primer mensaje", "HABLEMOS POR WHATSAPP"),
          title("WhatsApp de Mupu", "Te leemos.", 42, 34),
          text(
            "Información útil para consultar",
            "Si ya lo sabés, contanos destino, mes del viaje y cantidad de personas. Si no, empezamos juntos.",
            15,
            muted,
          ),
          button(
            "Escribinos por WhatsApp ↗",
            wa("Hola Mupu, quiero empezar a planificar mi próximo viaje."),
          ),
          button(
            "Otra línea: +54 9 11 5970 1234 ↗",
            "https://wa.me/5491159701234",
            "text",
          ),
          button("Llamar al +54 9 11 3422 4808", phone, "text"),
          button("info@mupuviajes.com.ar ↗", email, "text"),
        ],
        { padding: 28, gap: 16 },
        border,
      ),
      box(
        "Nuestra oficina",
        [
          small("Dónde encontrarnos", "SAN MIGUEL · BUENOS AIRES"),
          title("Oficina de Mupu", "También en persona.", 42, 34),
          text(
            "Dirección de Mupu",
            "Domingo F. Sarmiento 1355\nLocal 1 · San Miguel",
            18,
            ink,
          ),
          text(
            "Horario de atención",
            "Lunes a viernes\n10 a 13 h y 15 a 18 h",
            15,
            muted,
          ),
          button("Ver cómo llegar ↗", maps, "outline"),
          text(
            "Antes de venir",
            "Podés escribirnos antes de acercarte para coordinar tu consulta.",
            13,
            muted,
          ),
        ],
        { padding: 28, gap: 20 },
      ),
    ],
    { flow: "grid", columns: 2, gap: 24 },
  );
  channels.anchor = "consultas";
  const faq = section("Antes de empezar", [
    small("Preguntas habituales", "POR SI TE LO ESTABAS PREGUNTANDO"),
    title("Título de preguntas", "Empecemos por lo simple."),
    ...[
      [
        "¿Puedo consultar si todavía no elegí destino?",
        "Sí. Contanos qué te gustaría hacer, con quién viajás y qué época tenés en mente. Desde ahí pensamos alternativas.",
      ],
      [
        "¿Puedo comprar el viaje desde esta web?",
        "La propuesta se conversa con un vendedor. El equipo te orienta y confirma disponibilidad, servicios y cotización antes de reservar.",
      ],
      [
        "¿Dónde veo qué incluye el viaje?",
        "Los servicios incluidos, el alojamiento y los detalles dependen de la propuesta acordada. Pedí esa información al equipo antes de confirmar.",
      ],
    ].map(([q, a]) =>
      box(
        q,
        [
          title(`Pregunta: ${q}`, q, 25, 24, "h3"),
          text(`Respuesta: ${q}`, a, 15, muted),
        ],
        { padding: 0, gap: 14, maxWidth: 850, selfAlign: "start" },
      ),
    ),
  ]);
  page("/contacto", "Contacto", [
    intro(
      "Contacto con Mupu",
      "¿Planeamos\ntu próximo viaje?",
      "Elegí cómo te queda más cómodo hablar con nosotros. Una persona del equipo te ayuda a seguir.",
    ),
    channels,
    faq,
  ]);
  pages
    .find((p) => p.path === "/contacto")
    .elements[0].children.push(
      button(
        "Consultar por WhatsApp ↗",
        wa("Hola Mupu, quiero empezar a planificar mi próximo viaje."),
      ),
    );
  const contactPage = pages.find((p) => p.path === "/contacto");
  contactPage.elements[0].children.find(
    (n) => n.tag === "h1",
  ).appearance.mobile.fontSize = 38;
  contactPage.elements[0].children.at(-1).layout.mobile.width = 280;
  channels.children[0].children.find(
    (n) => n.type === "button",
  ).layout.mobile.width = 280;
  pages.find((p) => p.path === "/la-agencia").elements.at(-1).anchor =
    "consultas";
  for (const t of trips) {
    const tripHero = section(
      `Portada de ${t.name}`,
      [
        button("← Volver a destinos", "/viajes", "text"),
        box(
          `Primera mirada a ${t.name}`,
          [
            box(
              `Presentación de ${t.name}`,
              [
                small(`Región de ${t.name}`, `${t.region} · A TU MEDIDA`),
                title(`Nombre del destino ${t.name}`, t.name, 72, 48, "h1"),
                text(`Resumen del viaje ${t.name}`, t.mood, 20, muted, "p", 17),
                text(
                  "Fechas y tarifa",
                  "Fechas, duración y cotización a consultar.",
                  13,
                  muted,
                ),
                button("Consultar este viaje ↗", inquiry(t.name)),
              ],
              { gap: 24 },
            ),
            image(`Foto principal de ${t.name}`, t.key, t.alt, 440),
          ],
          {
            flow: "grid",
            columns: 2,
            stackOnTablet: true,
            gap: 48,
            align: "center",
          },
        ),
      ],
      { gap: 24 },
    );
    const details = section(
      `El viaje a ${t.name}`,
      [
        small(`Conocer ${t.name}`, "UN DESTINO, MUCHAS POSIBILIDADES"),
        title(`Invitación a ${t.name}`, "Imaginá tu propia versión."),
        text(`Descripción del viaje a ${t.name}`, t.description, 17, muted),
        box(
          `Ideas para ${t.name}`,
          t.ideas.map(([h, p]) =>
            box(
              h,
              [
                title(`Idea: ${h}`, h, 25, 24, "h3"),
                text(`Detalle: ${h}`, p, 14, muted),
              ],
              { gap: 14 },
            ),
          ),
          { flow: "grid", columns: 3, gap: 32 },
        ),
        text(
          "Aclaración de experiencias",
          "Estas ideas no constituyen un itinerario ni servicios incluidos. Acordamos el recorrido y sus condiciones con vos.",
          12,
          muted,
        ),
      ],
      { gap: 28 },
    );
    details.anchor = "el-viaje";
    const quote = wash(
      `Planificá ${t.name}`,
      section(
        `Consulta por ${t.name}`,
        [
          small("Una propuesta para vos", "LO DEFINIMOS CON VOS"),
          title(
            `Tu viaje a ${t.name}`,
            `Pensemos tu viaje\na ${t.name}.`,
            46,
            34,
          ),
          text(
            "Qué necesitamos para empezar",
            "Mes aproximado, cantidad de personas y una idea de los días que tenés. Con eso, empezamos a buscar alternativas.",
            16,
          ),
          button(`Consultar por ${t.name} ↗`, inquiry(t.name)),
          text(
            "Información comercial",
            "Las imágenes son ilustrativas. Disponibilidad, alojamiento, servicios incluidos y precio se confirman con un vendedor antes de reservar.",
            12,
            muted,
          ),
        ],
        { gap: 22 },
      ),
    );
    quote.anchor = "para-cotizar";
    const related = section("Otros destinos para inspirarte", [
      small("Seguí explorando", "OTRAS FORMAS DE CAMBIAR DE AIRE"),
      title("Título de relacionados", "¿Y si el próximo fuera…?", 40, 32),
      box(
        "Destinos relacionados",
        trips
          .filter((other) => other.slug !== t.slug)
          .map((other) => tripCard(other, 230)),
        { flow: "grid", columns: 2, gap: 32 },
      ),
    ]);
    related.anchor = "otros-destinos";
    page(`/viajes/${t.slug}`, t.name, [
      tripHero,
      section(
        "Recorré esta propuesta",
        [
          box(
            "Accesos de la ficha",
            [
              button("El viaje", "#el-viaje", "text"),
              button("Para cotizar", "#para-cotizar", "text"),
              button("Otros destinos", "#otros-destinos", "text"),
            ],
            {
              flow: "grid",
              columns: 3,
              gap: 12,
              mobile: { flow: "grid", columns: 3 },
            },
          ),
        ],
        { padding: 20 },
        border,
      ),
      details,
      quote,
      related,
    ]);
  }
  return JSON.parse(
    JSON.stringify({
      schemaVersion: 1,
      name: "Mupu Viajes",
      stickyHeader: true,
      theme: { background: paper, color: ink, accent: red, font: "sans" },
      pages,
      shared: { header: [header], footer: [footer] },
    }),
  );
}
