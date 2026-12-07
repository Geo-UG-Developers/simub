// Primeros auxilios básicos (funcionan sin internet: van dentro de la app).
// Basado en las guías públicas de la Cruz Roja y de la American Heart Association (AHA).
// PENDIENTE: revisión por personal médico de SIMUB antes de difundir.

const svg = (d: string) => `<svg viewBox="0 0 160 100" width="160" height="100" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ROJO = 'stroke="#C8102E"';

export type Auxilio = { id: string; titulo: string; cuando: string; dibujo: string; pasos: string[]; no: string[] };

export const AUXILIOS: Auxilio[] = [
  {
    id: 'rcp', titulo: 'RCP (adulto)', cuando: 'La persona no responde y no respira, o sólo boquea.',
    // Persona acostada y dos manos encimadas sobre el centro del pecho, con la flecha de compresión.
    dibujo: svg(`<circle cx="28" cy="70" r="10"/><path d="M38 70h96M40 80h92"/><path d="M134 70v10"/>
      <path ${ROJO} d="M78 18v26m-8-8 8 8 8-8"/><rect x="66" y="48" width="24" height="12" rx="5"/><rect x="68" y="40" width="20" height="10" rx="5"/>`),
    pasos: [
      'Revisa que el lugar sea seguro para ti.',
      'Tócale los hombros y háblale fuerte. Si no responde y no respira con normalidad, <b>llama al 911</b> con el altavoz encendido y pide que alguien traiga un desfibrilador (DEA) si hay uno cerca.',
      'Acuéstala boca arriba sobre una superficie firme.',
      'Pon el talón de una mano en el centro del pecho y la otra mano encima. Mantén los brazos rectos.',
      'Empuja fuerte y rápido: <b>al menos 5 cm de profundidad, de 100 a 120 veces por minuto</b>. Deja que el pecho regrese entre cada compresión.',
      'No te detengas hasta que llegue la ayuda, la persona empiece a respirar o llegue el desfibrilador. Si llega, enciéndelo y sigue sus instrucciones de voz.',
    ],
    no: ['No te detengas para revisar el pulso.', 'Si te cansas y hay otra persona, túrnense cada 2 minutos sin pausas largas.'],
  },
  {
    id: 'atragantamiento', titulo: 'Atragantamiento (adulto)', cuando: 'No puede hablar, toser ni respirar y se lleva las manos al cuello.',
    // Torso de frente con el puño arriba del ombligo y la flecha hacia adentro y arriba.
    dibujo: svg(`<circle cx="80" cy="16" r="10"/><path d="M60 32h40l6 58H54z"/><circle cx="80" cy="74" r="2.5"/>
      <circle ${ROJO} cx="80" cy="60" r="8"/><path ${ROJO} d="M106 74c-10-2-16-6-20-12m0 0 1 9m-1-9 9 0"/>`),
    pasos: [
      'Pregúntale: «¿Te estás ahogando?». Si asiente y no puede hablar ni toser, actúa. Pide a alguien que <b>llame al 911</b>.',
      'Párate detrás de la persona y rodea su cintura con tus brazos.',
      'Cierra un puño y colócalo <b>un poco arriba del ombligo</b>, con el pulgar hacia el abdomen. Sujeta el puño con la otra mano.',
      'Presiona con fuerza <b>hacia adentro y hacia arriba</b>, en golpes rápidos. Repite hasta que salga el objeto.',
      'Si la persona pierde el conocimiento, recuéstala en el piso, llama al 911 e inicia RCP.',
    ],
    no: ['En mujeres embarazadas o personas con mucho volumen abdominal, las compresiones se hacen en el centro del pecho.',
      'En bebés menores de 1 año la técnica es distinta: llama al 911 y sigue sus indicaciones.', 'Si la persona tose con fuerza, déjala toser; no le des golpes.'],
  },
  {
    id: 'quemaduras', titulo: 'Quemaduras', cuando: 'Por fuego, líquidos calientes, vapor u objetos calientes.',
    // Llave de agua sobre una mano.
    dibujo: svg(`<path d="M40 14h40v10H62v8"/><path d="M80 10v18"/><path stroke="#1F5FAD" d="M62 40v8m0 8v8m-6-20v6m12-6v6"/>
      <path d="M30 86c6-12 14-18 26-18h30c6 0 8 6 2 8H70m-40 10h70c8 0 10-8 2-10"/>`),
    pasos: [
      'Aleja a la persona de lo que la quemó.',
      'Enfría la quemadura con <b>agua corriente fresca (no helada) durante al menos 20 minutos</b>.',
      'Quita anillos, relojes o ropa cercana antes de que se hinche, siempre que no estén pegados a la piel.',
      'Cubre la zona sin apretar con una gasa limpia o plástico de cocina.',
      '<b>Llama al 911</b> si la quemadura es grande, profunda, en cara, manos, pies, genitales o articulaciones, si fue por electricidad o químicos, o si es un niño o un adulto mayor.',
    ],
    no: ['No pongas pasta de dientes, mantequilla, aceite ni remedios caseros.', 'No uses hielo.', 'No revientes las ampollas.', 'No despegues la ropa que esté pegada a la piel.'],
  },
  {
    id: 'sangrado', titulo: 'Sangrado abundante', cuando: 'Una herida que sangra mucho o no deja de sangrar.',
    // Brazo con una tela y una mano que presiona encima.
    dibujo: svg(`<rect x="14" y="58" width="132" height="24" rx="12"/><rect x="62" y="50" width="36" height="14" rx="3" ${ROJO}/>
      <path d="M66 22h28c4 0 6 3 6 6v20H60V28c0-3 2-6 6-6z"/><path ${ROJO} d="M80 6v10m-6-6 6 6 6-6"/>`),
    pasos: [
      '<b>Llama al 911</b> si el sangrado es abundante.',
      'Protégete las manos con guantes o una bolsa de plástico si puedes.',
      'Presiona la herida con fuerza y de forma continua con una tela limpia o gasa.',
      'Si la tela se empapa, <b>no la quites</b>: pon otra encima y sigue presionando.',
      'Mantén a la persona acostada y abrigada mientras llega la ayuda.',
    ],
    no: ['No levantes la tela para revisar si ya paró.', 'Un torniquete sólo debe ponerlo quien sabe hacerlo, en brazo o pierna, si la presión directa no detiene el sangrado.'],
  },
  {
    id: 'convulsiones', titulo: 'Convulsiones', cuando: 'La persona pierde el conocimiento y tiene movimientos bruscos que no controla.',
    // Persona de lado (posición de recuperación) y un reloj para contar el tiempo.
    dibujo: svg(`<circle cx="30" cy="62" r="10"/><path d="M40 66h50l14 14M90 66l20-8M60 66l-6 18"/><path d="M14 88h132"/>
      <circle cx="124" cy="26" r="14" ${ROJO}/><path ${ROJO} d="M124 18v8l6 4"/>`),
    pasos: [
      'Mantén la calma y <b>toma el tiempo</b> desde que empezó.',
      'Aparta objetos con los que se pueda golpear y protege su cabeza con algo suave.',
      'Afloja la ropa del cuello.',
      'Cuando terminen los movimientos, ponla <b>de lado</b> para que respire mejor y quédate con ella hasta que despierte por completo.',
      '<b>Llama al 911</b> si dura más de 5 minutos, se repite, se lastimó, no despierta, está embarazada, ocurrió en el agua o es la primera vez.',
    ],
    no: ['No la sujetes ni detengas sus movimientos.', 'No pongas nada en su boca.', 'No le des agua ni medicinas hasta que esté despierta por completo.'],
  },
];
