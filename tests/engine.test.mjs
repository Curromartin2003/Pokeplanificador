// Pruebas de la lógica: node --test tests/engine.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import * as E from "../js/engine.js";

const HOY = "2026-11-03"; // martes
const base = (semanas = {"2026-11-02": {libre: 6, luis: [0, 2]}}, extra = {}) => E.completar({inicio: "2026-11-02", semanas, ...extra});
const todos = (v = true) => E.OBJETIVOS.map(() => v);
const aplicar = (st, p) => E.completar({...st, ...p, semanas: {...st.semanas, ...(p.semanas || {})}, dias: {...st.dias, ...(p.dias || {})},
  manual: {...st.manual, ...(p.manual || {})}, materiales: {...st.materiales, ...(p.materiales || {})}});

test("tipos de día, minutos y 30 % de callejero", () => {
  const d = E.dias(base(), HOY, "2026-11-02", "2026-11-08");
  assert.deepEqual(d.map(x => x.tipo), ["luis", "estudio", "luis", "estudio", "estudio", "estudio", "libre"]);
  assert.deepEqual(d.map(x => x.total), [60, 180, 60, 180, 60, 180, 0]);
  assert.equal(d[1].minCal, 54); assert.equal(d[1].minEst, 126);
  assert.equal(d[4].minCal, 18); assert.equal(d[4].minEst, 42);
});

test("tiempo de un día cambiado solo ese día", () => {
  const st = base(undefined, {dias: {[HOY]: {h: 60}}});
  const d = E.dia(st, HOY, HOY);
  assert.equal(d.total, 60); assert.equal(d.minEst, 42); assert.ok(d.horasCambiadas);
  assert.equal(E.dia(st, HOY, "2026-11-05").total, 180);
});

test("alterna legislación y específico mientras van por la misma vuelta", () => {
  const d = E.dias(base(), HOY, HOY, "2026-11-15").filter(x => x.tipo === "estudio");
  d.forEach((x, i) => assert.equal(x.materia, i % 2 ? "esp" : "leg"));
});

test("el plan sigue donde se quedó; lo no hecho se recoloca", () => {
  let st = base();
  const d1 = E.dia(st, HOY, HOY);
  assert.equal(d1.plan[0].n, 1); assert.equal(d1.plan[0].desde, 0);
  // Si hoy no estudio, el próximo día de legislación empieza en el mismo sitio.
  const sig = E.dias(st, "2026-11-07", "2026-11-04", "2026-11-14").find(x => x.materia === "leg" && x.fecha >= "2026-11-07");
  assert.equal(sig.plan[0].id, d1.plan[0].id); assert.equal(sig.plan[0].desde, 0);
  // Marcado, el siguiente de legislación sigue después.
  st = aplicar(st, E.marcar(st, HOY, HOY, E.I_ESTUDIO, true));
  const sig2 = E.dias(st, "2026-11-07", "2026-11-04", "2026-11-14").find(x => x.materia === "leg" && x.fecha > HOY);
  assert.notEqual(sig2.plan[0].id, d1.plan[0].id);
  assert.equal(Math.round(E.progreso(st, HOY).leg.pctVuelta * E.cola(st, "leg").tot[0]), 126);
});

test("marcar guarda los trozos hechos y desmarcar los quita", () => {
  const st = base();
  const p = E.marcar(st, HOY, HOY, E.I_ESTUDIO, true);
  assert.equal(p.dias[HOY].s.t, "leg"); assert.equal(p.dias[HOY].s.m, 126);
  assert.ok(p.dias[HOY].s.items.length >= 1);
  const st2 = aplicar(st, p);
  assert.equal(E.marcar(st2, HOY, HOY, E.I_ESTUDIO, false).dias[HOY].s, null);
});

test("puntos: todos +1, falla uno 0, falla dos o más −1, libre no cuenta", () => {
  const d = {tipo: "estudio"};
  assert.equal(E.puntosDia(d, {c: todos()}), 1);
  const uno = todos(); uno[2] = false;
  assert.equal(E.puntosDia(d, {c: uno}), 0);
  const dos = [...uno]; dos[5] = false;
  assert.equal(E.puntosDia(d, {c: dos}), -1);
  assert.equal(E.puntosDia(d, undefined), -1);
  assert.equal(E.puntosDia({tipo: "libre"}, undefined), null);
});

test("resumen: total, racha y días sin marcar restan", () => {
  const uno = todos(); uno[0] = false;
  const st = base(undefined, {dias: {"2026-11-02": {c: todos()}, "2026-11-03": {c: uno}, "2026-11-04": {c: todos()}, "2026-11-05": {c: todos()}}});
  const r = E.resumen(st, "2026-11-10");
  assert.equal(r.total, 1 + 0 + 1 + 1 - 1 - 1 - 1);
  assert.equal(r.racha, 0); assert.equal(r.mejor, 2);
});

test("específico: solo entran los temas con PDF; legislación entera", () => {
  const st = base();
  const n = t => new Set(E.cola(st, t).items.filter(c => c.v === 1).map(c => c.n));
  assert.equal(n("leg").size, 12);
  const esp = n("esp");
  assert.ok(esp.has(6) && esp.has(13) && esp.has(17));
  assert.ok(!esp.has(2) && !esp.has(11) && !esp.has(19));
  assert.ok(E.temasSinMaterial(st).some(x => x.n === 2));
});

test("subir un PDF mete el tema en la vuelta y retrasa la fecha", () => {
  const st = base();
  const antes = E.previsiones(st, HOY)[0];
  const st2 = aplicar(st, {materiales: {esp2: [{id: "x", doc: "SPEIS Andalucía", wpm: 70, pal: Array(30).fill(500), t: HOY}]}});
  assert.ok(E.cola(st2, "esp").items.some(c => c.n === 2 && c.v === 1));
  assert.ok(E.previsiones(st2, HOY)[0] > antes);
});

test("los PDF se parten en trozos de ~50 min por páginas", () => {
  const ps = E.partesDePdf({doc: "X", wpm: 70, pal: Array(20).fill(700)});
  assert.ok(ps.length >= 3);
  assert.ok(ps.every(p => p.min <= 75 && p.min >= 15));
  assert.equal(ps[0].ref, "X · págs. 1-" + ps[0].ref.split("-")[1]);
});

test("marcar un tema como visto lo saca de la 1.ª vuelta y vuelve en la 2.ª", () => {
  const st = aplicar(base(), E.visto(base(), HOY, "esp", 1));
  assert.ok(E.temaVisto(st, HOY, "esp", 1));
  const d = E.dias(st, HOY, HOY, "2026-11-10").filter(x => x.materia === "esp");
  assert.ok(d[0].plan.every(it => it.n !== 1));
  const v2 = E.cola(st, "esp").items.find(c => c.v === 2 && c.n === 1);
  assert.ok(v2 && E.fraccion(E.hecho(st, HOY), v2.id) === 0);
});

test("empezar aquí: lo anterior hecho, lo demás pendiente", () => {
  const st = base();
  const c = E.cola(st, "esp").items.find(x => x.v === 1 && x.n === 6);
  const st2 = aplicar(st, E.irA(st, HOY, "esp", c.id));
  assert.equal(E.progreso(st2, HOY).esp.actual.id, c.id);
});

test("vueltas a la par: acabada la legislación, solo específico; luego se empieza todo", () => {
  const st = base();
  const qL = E.cola(st, "leg");
  // Toda la legislación de la 1.ª vuelta hecha salvo 10 min del último trozo.
  const des = {};
  qL.items.filter(c => c.v === 1).forEach(c => { des[c.id] = 1; });
  const ult = qL.items.filter(c => c.v === 1).pop();
  des[ult.id] = 1 - 10 / ult.min;
  const s2 = aplicar(st, {manual: des});
  const hoy = E.dia(s2, HOY, HOY);
  assert.equal(hoy.partes[0].t, "leg"); assert.equal(hoy.partes[0].m, 10);
  assert.equal(hoy.partes[1].t, "esp"); assert.equal(hoy.partes[1].m, 116);
  // Después, todos los días son de específico.
  const ds = E.dias(s2, HOY, "2026-11-04", "2026-11-30").filter(d => d.tipo === "estudio");
  assert.ok(ds.every(d => d.partes.every(x => x.t === "esp")));
  // En toda la previsión, la 2.ª vuelta de legislación no empieza antes de acabar la 1.ª de específico.
  const qE = E.cola(st, "esp");
  E.recorrer(st, HOY, "2028-12-31", d => {
    if (d.tipo !== "estudio") return;
    const espAcabado = qE.items.every(c => c.v !== 1 || E.fraccion(d.h, c.id) > 0.999);
    for (const it of d.plan) if (it.t === "leg" && it.v === 2) assert.ok(espAcabado, d.fecha);
  });
});

test("previsiones: fechas crecientes y el ritmo intenso acaba antes", () => {
  const st = base();
  const p = E.previsiones(st, HOY);
  assert.equal(p.length, 4);
  for (let i = 1; i < 4; i++) assert.ok(p[i] > p[i - 1]);
  const c = E.comparaRitmos(st, HOY), f = r => c.find(x => x.ritmo === r).fechas[0];
  assert.ok(f("intenso") < f("competitivo") && f("competitivo") < f("base"));
});

test("semilla: semana, martes de 1 h, temas vistos y Constitución desde el Cap. III", () => {
  const st = E.completar(E.estadoNuevo(HOY));
  const st2 = aplicar(st, E.semilla(st, HOY));
  assert.deepEqual(st2.semanas["2026-11-02"], {libre: 5, luis: [3, 6]});
  assert.equal(E.dia(st2, HOY, HOY).total, 60);
  assert.ok(E.temaVisto(st2, HOY, "esp", 1) && E.temaVisto(st2, HOY, "esp", 3));
  const pr = E.progreso(st2, HOY);
  assert.equal(pr.leg.actual.n, 1); assert.match(pr.leg.actual.nombre, /Cap\. III/);
  assert.equal(pr.esp.actual.n, 4);
  assert.equal(E.semilla(st2, HOY), null);
});

test("tiempo real: si tardas más de lo previsto, lo que queda se alarga y la vuelta se retrasa", () => {
  let st = base();
  const antes = E.previsiones(st, HOY)[0];
  const c0 = E.cola(st, "leg").items[5].min;
  st = aplicar(st, E.marcar(st, HOY, HOY, E.I_ESTUDIO, true));
  const p = E.tiempoReal(st, HOY, 252); // el doble de los 126 previstos
  st = E.completar({...st, dias: {...st.dias, [HOY]: {...st.dias[HOY], s: {...st.dias[HOY].s, ...p.dias[HOY].s}}}});
  const cal = E.calibracion(st);
  assert.ok(cal.leg > 1.4 && cal.leg < 2); assert.equal(cal.esp, 1);
  assert.ok(E.cola(st, "leg").items[5].min > c0);
  assert.ok(E.previsiones(st, HOY)[0] > antes);
  // Lo ya hecho se conserva.
  assert.ok(E.progreso(st, HOY).leg.pctVuelta > 0);
});

test("«No entra» quita una parte de todas las vueltas y se puede volver a meter", () => {
  const st = base();
  const c = E.cola(st, "esp").items.find(x => x.v === 1 && x.n === 8 && /1846-2/.test(x.nombre));
  const tot0 = E.cola(st, "esp").tot;
  const st2 = aplicar(st, E.noEntra("esp", 8, c));
  st2.fuera = {esp8: E.noEntra("esp", 8, c).fuera.esp8};
  assert.ok(!E.cola(st2, "esp").items.some(x => x.id === c.id));
  assert.ok(E.cola(st2, "esp").tot[0] < tot0[0] && E.cola(st2, "esp").tot[1] < tot0[1]);
  const st3 = E.completar({...st2, fuera: {esp8: {...st2.fuera.esp8, ...E.noEntra("esp", 8, c, false).fuera.esp8}}});
  assert.ok(E.cola(st3, "esp").items.some(x => x.id === c.id));
});

test("puntos iniciales (7) y tiempo por tema con lo apuntado", () => {
  const st0 = E.completar(E.estadoNuevo(HOY));
  const st = aplicar(st0, E.semilla(st0, HOY));
  // Las semillas dejan el total fijado en 12 (la 2 ponía 7; la 6 lo ajusta a 12).
  assert.equal(E.resumen(st, HOY).total, 12);
  let s2 = aplicar(st, E.marcar(st, HOY, HOY, E.I_ESTUDIO, true));
  s2 = E.completar({...s2, dias: {...s2.dias, [HOY]: {...s2.dias[HOY], s: {...s2.dias[HOY].s, real: 50}}}});
  const t = E.tiemposTema({...s2, tiemposManual: {}}, HOY);  // sin las correcciones a mano de las semillas
  const total = Object.values(t).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - 50) < 0.5);
  assert.ok(t["leg1|1"] > 0);
});

test("día con 0 h de estudio: no cuentan estudio ni callejero, con los otros 6 se suma", () => {
  const seis = todos(); seis[E.I_ESTUDIO] = false; seis[4] = false;
  const st = base(undefined, {dias: {[HOY]: {h: 0, c: seis}}});
  const d = E.dia(st, HOY, HOY);
  assert.ok(d.sinEstudio); assert.equal(d.minEst, 0); assert.equal(d.minCal, 0);
  assert.equal(E.puntosDia(d, st.dias[HOY]), 1);
  const cinco = [...seis]; cinco[0] = false;
  assert.equal(E.puntosDia(d, {c: cinco}), 0);
  // No gasta el turno: el siguiente día de estudio sigue tocando legislación.
  const sig = E.dias(st, HOY, "2026-11-04", "2026-11-10").find(x => x.tipo === "estudio");
  assert.equal(sig.materia, "leg");
});

test("Mi parque: minutos, monedas y tienda", () => {
  const st = base(undefined, {dias: {[HOY]: {ses: [{tipo: "estudio", est: 50, desc: 10, obj: "arbol", ok: true}, {tipo: "callejero", est: 20, desc: 0, obj: "extintor", ok: true}]},
    "2026-11-02": {s: {t: "leg", m: 42, real: 30, items: []}}}, parque: {compras: {hacha: HOY}}});
  const e = E.estadisticas(st, HOY);
  assert.equal(e.hoy, 70); assert.equal(e.total, 100); assert.equal(e.semana, 100); assert.equal(e.desc, 10);
  assert.equal(e.monedas, 100 - 100);
  assert.ok(E.tengo(st, "hacha") && E.tengo(st, "extintor") && !E.tengo(st, "autoescala"));
  assert.equal(e.plantados.length, 2);
});

test("«Hasta aquí»: lo anterior hecho, la parte a medias y marcar el estudio no vuelve a sumar", () => {
  let st = base();
  const d = E.dia(st, HOY, HOY);
  const segundo = d.plan[1];
  st = aplicar(st, E.hastaAqui(st, HOY, HOY, segundo.id, 0.5));
  st.dias[HOY] = {...st.dias[HOY], hastaAqui: true};
  const h = E.hecho(st, HOY);
  assert.equal(E.fraccion(h, d.plan[0].id), 1);
  assert.ok(Math.abs(E.fraccion(h, segundo.id) - 0.5) < 1e-9);
  const p = E.marcar(st, HOY, HOY, E.I_ESTUDIO, true);
  assert.deepEqual(p.dias[HOY].s.items, []);
  const st2 = aplicar(st, p);
  assert.ok(Math.abs(E.fraccion(E.hecho(st2, HOY), segundo.id) - 0.5) < 1e-9);
});

test("ciudad: cada repetición es otra copia en el mapa y las zonas se abren con las horas", () => {
  const ses = [{tipo: "estudio", est: 30, obj: "extintor", ok: true}, {tipo: "estudio", est: 30, obj: "extintor", ok: true},
    {tipo: "estudio", est: 30, obj: "bul", ok: true}, {tipo: "estudio", est: 5, obj: "bul", ok: false}];
  const st = base(undefined, {dias: {[HOY]: {ses}}});
  const p = E.piezasCiudad(st, HOY);
  assert.deepEqual(p.map(x => x.key), ["extintor", "extintor_2", "bul"]);
  assert.ok(E.zonaAbierta("parque", 0) && !E.zonaAbierta("maniobras", 39 * 60) && E.zonaAbierta("maniobras", 40 * 60));
  assert.ok(E.TIENDA.reduce((a, x) => a + x.precio, 0) > 120000, "completarlo todo lleva muchísimas horas");
});

test("semilla 4: devuelve la sesión perdida sin tocar las demás y sin duplicarla", () => {
  const ses = [{tipo: "estudio", est: 20, obj: "extintor", ok: true, ini: "2026-11-04T08:00:00Z"}];
  const st = E.completar({...E.estadoNuevo("2026-11-03"), semilla: 3, dias: {"2026-11-04": {ses, c: [true]}}});
  const p = E.semilla(st, "2026-11-04");
  assert.ok(p.semilla >= 4);
  assert.equal(p.dias["2026-11-04"].ses, undefined, "no reescribe la lista");
  assert.equal(p.dias["2026-11-04"].sesiones.dev33.est, 33);
  const st2 = E.completar({...st, dias: {"2026-11-04": {...st.dias["2026-11-04"], sesiones: p.dias["2026-11-04"].sesiones}}});
  assert.equal(E.minutosDia(st2.dias["2026-11-04"]).cal, 33);
  assert.equal(E.sesionesDe(st2.dias["2026-11-04"]).length, 2);
  // Si ya existe una sesión igual, no se duplica.
  const st3 = E.completar({...st2, semilla: 3});
  assert.equal((E.semilla(st3, "2026-11-04").dias || {})["2026-11-04"], undefined);
});

test("semana con 3 clases de Luis", () => {
  const st = base({"2026-11-02": {libre: 6, luis: [0, 2, 4]}});
  const d = E.dias(st, HOY, "2026-11-02", "2026-11-08");
  assert.deepEqual(d.map(x => x.tipo), ["luis", "estudio", "luis", "estudio", "luis", "estudio", "libre"]);
});

test("objetivos: cambiar, quitar y añadir sin tocar los días pasados", () => {
  let st = base(undefined, {dias: {"2026-11-02": {c: todos()}}});
  const ayer = E.dia(st, HOY, "2026-11-02");
  assert.equal(E.puntosDia(ayer, st.dias["2026-11-02"], st), 1);
  st = E.completar({...st, ...E.editarObjetivo(st, 1, "Creatina y vitaminas", "💊")});
  assert.equal(E.listaObjetivos(st)[1].t, "Creatina y vitaminas");
  st = E.completar({...st, ...E.quitarObjetivo(st, 6, HOY)});
  assert.deepEqual(E.quitarObjetivo(st, E.I_ESTUDIO, HOY), {});
  st = E.completar({...st, ...E.anadirObjetivo(st, "Leer 10 páginas", "📖", HOY)});
  const l = E.listaObjetivos(st);
  assert.equal(l.length, 9); assert.equal(l[8].desde, HOY); assert.equal(l[6].hasta, HOY);
  // Ayer siguen contando los 8 de entonces; hoy cuentan 8 (7 de antes + el nuevo).
  assert.deepEqual(E.objetivosDelDia(ayer, st), [0, 1, 2, 3, 4, 5, 6, 7]);
  const d = E.dia(st, HOY, HOY);
  assert.deepEqual(E.objetivosDelDia(d, st), [0, 1, 2, 3, 4, 5, 7, 8]);
  assert.equal(E.puntosDia(ayer, st.dias["2026-11-02"], st), 1);
  const c = l.map(() => true); c[6] = false;
  assert.equal(E.puntosDia(d, {c}, st), 1);
  c[8] = false;
  assert.equal(E.puntosDia(d, {c}, st), 0);
  assert.equal(E.marcar(st, HOY, HOY, 8, true).dias[HOY].c.length, 9);
});

test("temporizador libre: apunta solo las partes que dices", () => {
  const st = base();
  const {v, partes} = E.partesTema(st, HOY, "leg", 1);
  assert.equal(v, 1); assert.ok(partes.length >= 3);
  const p = E.estudiado(st, HOY, [partes[1].id], {id: partes[2].id, frac: 0.5});
  const s2 = aplicar(st, p);
  const h = E.hecho(s2, HOY);
  assert.equal(Math.round((h[partes[0].id] || 0) * 100), 0, "la parte de antes sigue sin hacer");
  assert.equal(Math.round(h[partes[1].id] * 100), 100);
  assert.equal(Math.round(h[partes[2].id] * 100), 50);
  // Si ya iba más avanzada, decir menos no la hace retroceder.
  const s3 = aplicar(s2, E.estudiado(s2, HOY, [], {id: partes[2].id, frac: 0.2}));
  assert.equal(Math.round(E.hecho(s3, HOY)[partes[2].id] * 100), 50);
});

test("reparto del tiempo por materia y tiempo de cada tema con el temporizador", () => {
  const st0 = base();
  const parte = E.partesTema(st0, HOY, "esp", 1).partes[0];
  const st = base(undefined, {dias: {
    // Martes 3: día de estudio (legislación) con 40 min de temporizador sin parte, 20 de callejero.
    [HOY]: {sesiones: {a: {tipo: "estudio", est: 40, ini: "1"}, b: {tipo: "callejero", est: 20, ini: "2"}}},
    // Miércoles 4 (clase de Luis): temporizador libre de 30 min apuntado en el tema 1 de específico.
    "2026-11-04": {sesiones: {c: {tipo: "estudio", est: 30, ini: "3", libre: true, estudiado: {t: "esp", n: 1, ids: [parte.id], medias: null}}}},
  }});
  const r = E.repartoMinutos(st, "2026-11-04");
  assert.deepEqual(r.total, {leg: 40, esp: 30, cal: 20, clase: 0, otro: 0});
  assert.deepEqual(r.semana, r.total);
  const t = E.tiemposTema(st, "2026-11-04");
  assert.equal(Math.round(t[`esp1|${parte.v}`]), 30);
});

test("temporizador en la clase de Luis: cuenta como estudio y se lleva aparte", () => {
  const st = base(undefined, {dias: {"2026-11-02": {sesiones: {a: {tipo: "clase", est: 50, ini: "1"}, b: {tipo: "callejero", est: 15, ini: "2"}}}}});
  const m = E.minutosDia(st.dias["2026-11-02"]);
  assert.equal(m.est, 50); assert.equal(m.clase, 50); assert.equal(m.total, 65);
  const r = E.repartoMinutos(st, HOY);
  assert.deepEqual(r.total, {leg: 0, esp: 0, cal: 15, clase: 50, otro: 0});
});

test("semilla 5: día cumplido sin marcar y tiempo de tema corregido", () => {
  // Lunes 23-11-2026 de estudio (sin clases de Luis esa semana).
  const st = E.completar({inicio: "2026-11-02", semanas: {"2026-11-23": {libre: 6, luis: [1, 3]}}, semilla: 4});
  const hoy = "2026-11-24";
  const d = E.dia(st, hoy, "2026-11-23");
  assert.equal(E.puntosDia(d, st.dias["2026-11-23"], st), -1);
  const p = E.semilla(st, hoy);
  assert.ok(p.semilla >= 5);
  const s2 = E.completar({...st, ...p, dias: {...st.dias, ...p.dias}});
  assert.equal(E.puntosDia(E.dia(s2, hoy, "2026-11-23"), s2.dias["2026-11-23"], s2), 1);
  assert.ok(s2.dias["2026-11-23"].s && s2.dias["2026-11-23"].s.items.length > 0, "apunta el estudio del plan de ese día");
  assert.equal(E.tiemposTema(s2, hoy)["leg1|1"], 120);
});

test("guardado en Firestore: listas dentro de listas se envuelven y se recuperan igual", async () => {
  const S = await import("../js/store.js");
  const p = {dias: {"2026-11-23": {c: [true, false], s: {t: "leg", items: [["leg1", 1], ["leg3", 0.34]]}, cal: ["Sur"]}}, parque: {pos: {a: [1, 2, 0]}}};
  const f = S.aFirestore(p);
  const anidada = v => Array.isArray(v) ? v.some(x => Array.isArray(x) || anidada(x)) : v && typeof v === "object" ? Object.values(v).some(anidada) : false;
  assert.equal(anidada(f), false, "no queda ninguna lista dentro de otra");
  assert.deepEqual(S.desdeFirestore(f), p);
});

test("semilla 6: el total de puntos queda fijado en 12", () => {
  const st = E.completar({inicio: "2026-11-02", semanas: {"2026-11-23": {libre: 6, luis: [1, 3]}}, semilla: 4, puntosIniciales: 7});
  const hoy = "2026-11-25";
  const p = E.semilla(st, hoy);
  assert.equal(p.semilla, 6);
  const s2 = E.completar({...st, ...p, dias: {...st.dias, ...p.dias}});
  assert.equal(E.resumen(s2, hoy).total, 12);
  // Ya aplicada, no se repite.
  assert.equal(E.semilla(s2, hoy), null);
});

test("nunca se envían objetos vacíos a Firestore (con merge borrarían lo que hay)", async () => {
  const S = await import("../js/store.js");
  const f = S.aFirestore({semilla: 6, dias: {}, semanas: {}, manual: {}, parque: {pos: {}}, x: undefined, puntosIniciales: 3});
  assert.deepEqual(f, {semilla: 6, puntosIniciales: 3});
  const st = E.completar({inicio: "2026-11-02", semilla: 5});
  const p = E.semilla(st, "2026-11-25");
  assert.ok(!("dias" in p) && !("semanas" in p) && !("manual" in p), "la semilla no lleva apartados vacíos");
});

test("repaso espaciado: sale al día siguiente, se aleja si se recuerda y vuelve mañana si cuesta", () => {
  let st = base();
  const id = E.cola(st, "leg").items[0].id;
  assert.equal(E.repasos(st, HOY).todos.length, 0);
  st = aplicar(st, {dias: {[HOY]: {s: {items: [[id, 1]]}}}});
  assert.equal(E.repasos(st, HOY).pend.length, 0);
  const d1 = "2026-11-04";
  assert.deepEqual(E.repasos(st, d1).hoy.flatMap(x => x.partes.map(y => y.id)), [id]);
  const p = E.repasar(st, d1, id, 2);
  assert.equal(p.repasos[id].f, "2026-11-11");
  assert.equal(E.repasar(st, d1, id, 1).repasos[id].f, "2026-11-07");
  st = E.completar({...st, ...p});
  assert.equal(E.repasos(st, d1).pend.length, 0);
  assert.equal(E.repasos(st, "2026-11-11").pend.length, 1);
  const q = E.repasar(st, "2026-11-11", id, 0, " plazos ");
  assert.equal(q.repasos[id].f, "2026-11-12"); assert.equal(q.repasos[id].nota, "plazos");
  assert.equal(E.repasos(E.completar({...st, ...q}), "2026-11-11").todos[0].nivel, "floja");
});

test("repaso: un test por tema, como mucho 2 al día, y no cambia ni el plan ni los puntos", () => {
  const st0 = base(), q = E.cola(st0, "leg").items, its = [1, 1, 2, 3].map((n, i) => q.filter(c => c.n === n)[i === 1 ? 1 : 0]);
  let st = aplicar(st0, {manual: Object.fromEntries(its.map(c => [c.id, 1]))});
  assert.deepEqual(E.repasos(st, HOY).hoy.map(x => [x.n, x.partes.length]), [[1, 2], [2, 1]]);
  const plan = JSON.stringify(E.dia(st, HOY, HOY).plan), pts = E.resumen(st, HOY).total;
  st = E.completar({...st, ...E.apuntarTest(st, HOY, "z", {tipo: "generado", t: "leg", n: 1, ok: 7, mal: 3, bl: 0}, its.slice(0, 2).map(c => c.id))});
  assert.deepEqual(E.repasos(st, HOY).hoy.map(x => x.n), [2]);
  assert.equal(JSON.stringify(E.dia(st, HOY, HOY).plan), plan);
  assert.equal(E.resumen(st, HOY).total, pts);
});

test("test: el resultado decide cuándo vuelve y se guarda en cada parte", () => {
  const st0 = base(), id = E.cola(st0, "leg").items[0].id;
  let st = aplicar(st0, {manual: {[id]: 1}});
  const bien = E.apuntarTest(st, HOY, "a", {tipo: "oficial", t: "leg", n: 1, ok: 8, mal: 2, bl: 0}, [id]);
  assert.equal(bien.repasos[id].r, 2); assert.equal(bien.tests.a.f, HOY);
  assert.equal(E.apuntarTest(st, HOY, "a", {ok: 6, mal: 3, bl: 1}, [id]).repasos[id].r, 1);
  assert.equal(E.apuntarTest(st, HOY, "a", {ok: 5, mal: 5, bl: 0}, [id]).repasos[id].r, 0);
  assert.ok(!("repasos" in E.apuntarTest(st, HOY, "a", {ok: 5, mal: 5, bl: 0})), "sin apartados vacíos");
});

test("repasos según el tiempo del día y test mixto el fin de semana de estudio", () => {
  const st0 = base(), its = [...E.cola(st0, "leg").items.slice(0, 1), ...E.cola(st0, "esp").items.slice(0, 1)];
  let st = aplicar(st0, {manual: Object.fromEntries(its.map(c => [c.id, 1]))});
  assert.deepEqual(["2026-11-03", "2026-11-04", "2026-11-06", "2026-11-07", "2026-11-08"].map(f => E.cupoRepasos(st, f)), [2, 1, 1, 2, 0]);
  assert.equal(E.tocaMixto(st, "2026-11-06"), false); assert.equal(E.tocaMixto(st, "2026-11-08"), false);
  assert.equal(E.tocaMixto(st, "2026-11-07"), true);
  const p = E.temasFlojos(st, "2026-11-07", ["leg" + its[0].n]);
  assert.equal(p.repasos[its[0].id].f, "2026-11-08");
  st = E.completar({...st, ...E.apuntarTest(st, "2026-11-07", "m", {tipo: "oficial", ok: 20, mal: 10, bl: 0})});
  assert.equal(E.tocaMixto(st, "2026-11-07"), false);
});

test("los test de hoy: preguntas, tema y tipo según el día", () => {
  const st0 = base(), L = E.cola(st0, "leg").items, ver = (st, f) => E.testsDeHoy(st, f).map(x => [x.clase, x.k || "", x.preg, x.tipo]);
  assert.deepEqual(ver(st0, HOY), [["estudio", "leg1", 15, "generado"]], "3 h, tema a medias");
  assert.deepEqual(ver(st0, "2026-11-08"), [], "día libre: nada");
  assert.equal(E.testsDeHoy(st0, "2026-11-06")[0].preg, 10, "1 h: 10 preguntas");
  // Tema 2 entero visto hace tiempo: sale de repaso con oficiales, y el día de Luis solo eso.
  const st = aplicar(st0, {manual: Object.fromEntries(L.filter(c => c.v === 1 && c.n === 2).map(c => [c.id, 1]))});
  assert.deepEqual(ver(st, HOY)[1], ["repaso", "leg2", 10, "oficial"]);
  assert.deepEqual(ver(st, "2026-11-04"), [["repaso", "leg2", 10, "oficial"]]);
  // Al apuntar el del estudio no se gasta el repaso, y lo estudiado hoy vuelve en 3 días como mucho.
  const id = L[0].id, st2 = aplicar(st, {dias: {[HOY]: {s: {items: [[id, 1]]}}}});
  const p = E.apuntarTestEstudio(st2, HOY, "a", {tipo: "generado", t: "leg", n: 1, ok: 15, mal: 0, bl: 0});
  assert.equal(p.repasos[id].f, "2026-11-06");
  const l = E.testsDeHoy(E.completar({...st2, ...p}), HOY);
  assert.ok(l[0].hecho && l[0].clase === "estudio"); assert.equal(l[1].k, "leg2"); assert.equal(l[1].hecho, null);
});

test("el día del test mixto sustituye al repaso y sigue saliendo como hecho", () => {
  const st0 = base(), ids = ["leg", "esp"].map(t => E.cola(st0, t).items[0].id), f = "2026-11-07";
  let st = aplicar(st0, {manual: Object.fromEntries(ids.map(i => [i, 1]))});
  assert.deepEqual(E.testsDeHoy(st, f).map(x => [x.clase, x.preg]), [["estudio", 10], ["mixto", 30]]);
  st = E.completar({...st, ...E.apuntarTest(st, f, "m", {tipo: "mixto", ok: 20, mal: 10, bl: 0})});
  const l = E.testsDeHoy(st, f);
  assert.deepEqual(l.map(x => [x.clase, !!x.hecho]), [["estudio", false], ["mixto", true]]);
});
