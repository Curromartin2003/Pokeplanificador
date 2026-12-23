// Interfaz del planificador. Pinta todo a partir del estado (engine.js) y guarda los cambios con store.js.
import * as E from "./engine.js";
import {abrir} from "./store.js";
import * as P3 from "./parque3d.js";
import {FUENTE, CAMBIOS} from "./temario.js";

const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const params = new URLSearchParams(location.search);
// ?hoy=AAAA-MM-DD solo para pruebas.
const HOY = () => params.get("hoy") || E.hoyLocal();

let store = null, st = null, listo = false;
const ui = {vista: "hoy", fecha: null, semana: null, abierto: {}, modalSemana: null, login: {paso: "email", email: "", err: "", msg: ""}};

/* ---------- arranque ---------- */
async function main() {
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    // Cuando llega una versión nueva de la app, se recarga sola una vez para enseñarla (el temporizador sigue: está guardado).
    const habia = !!navigator.serviceWorker.controller;
    let recargada = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (habia && !recargada) { recargada = true; location.reload(); } });
    navigator.serviceWorker.register("sw.js").then(r => r.update()).catch(() => {});
  }
  try {
    store = await abrir({onEstado, onUsuario});
  } catch (e) {
    pantalla(`<div class="vacio"><h2>No se pudo conectar</h2><p>Comprueba la conexión y vuelve a abrir la app.</p></div>`);
  }
  // Al volver a la app (o al cambiar de día con la app abierta) se repinta.
  let ultimo = HOY();
  document.addEventListener("visibilitychange", () => { if (!document.hidden && HOY() !== ultimo) { ultimo = HOY(); ui.fecha = null; pintar(); } });
  setInterval(() => { if (HOY() !== ultimo) { ultimo = HOY(); ui.fecha = null; pintar(); } }, 60000);
}

function onUsuario(u) {
  if (!u) { listo = false; pintarLogin(); return; }
  if (u.sinVerificar) { ui.login = {paso: "email", email: u.email, err: "Tu correo aún no está confirmado. Confírmalo desde Pokecallejero y vuelve a entrar."}; pintarLogin(); return; }
  if (u.error) { pantalla(`<div class="vacio"><h2>Sin acceso</h2><p>Tu cuenta no tiene permiso (${esc(u.error)}). Habla con el administrador de Pokecallejero.</p><button class="btn" id="salir">Salir</button></div>`); $("#salir").onclick = () => store.salir(); return; }
  $("#login").hidden = true;
  $("#app").hidden = false;
}

function onEstado(raw, definitivo, desdeCache) {
  const hoy = HOY();
  if (!raw) {
    if (!definitivo) return;
    const nuevo = E.estadoNuevo(hoy);
    st = E.completar(nuevo);
    store.guardar({...nuevo, ...E.fijarBase(st, hoy)});
    return;
  }
  st = E.completar(raw);
  // Lo que se contó por el chat (temario.js → SEMILLA) se aplica una vez.
  // Nunca con la copia guardada en el dispositivo (podría estar atrasada): solo con los datos del servidor.
  const sem = desdeCache ? null : E.semilla(st, hoy);
  if (sem && !ui.semillaEnviada) { ui.semillaEnviada = true; guardar(sem); }
  listo = true;
  pintar();
}

// Si un cambio no se puede guardar en la cuenta, se avisa (antes se perdía sin decir nada).
window.addEventListener("pp-error-guardar", () => {
  let t = document.getElementById("errorGuardar");
  if (!t) { t = document.createElement("div"); t.id = "errorGuardar"; t.className = "toast-error"; document.body.appendChild(t); }
  t.textContent = "⚠️ No se ha podido guardar el último cambio en tu cuenta. Vuelve a intentarlo y, si sigue pasando, avísame.";
  t.hidden = false; clearTimeout(t._h); t._h = setTimeout(() => { t.hidden = true; }, 9000);
});
async function guardar(parche) {
  st = E.completar(fusion(st, parche));
  pintar();
  await store.guardar(parche);
}
function fusion(a, b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return b;
  const o = {...a};
  for (const [k, v] of Object.entries(b)) o[k] = v && typeof v === "object" && !Array.isArray(v) ? fusion(a && a[k] || {}, v) : v;
  return o;
}

/* ---------- acceso (Firebase) ---------- */
function pintarLogin() {
  $("#app").hidden = true;
  const box = $("#login");
  box.hidden = false;
  const g = ui.login;
  const err = g.err ? `<p class="err" role="alert">${esc(g.err)}</p>` : "";
  const msg = g.msg ? `<p class="nota">${esc(g.msg)}</p>` : "";
  box.querySelector(".cuerpo").innerHTML = `
    <form id="fLogin" novalidate>
      <label class="campo"><span>Correo</span><input id="lEmail" type="email" autocomplete="email" inputmode="email" value="${esc(g.email)}" placeholder="nombre@correo.com"></label>
      <label class="campo"><span>Contraseña</span><input id="lPw" type="password" autocomplete="current-password"></label>
      ${err}${msg}
      <button class="btn grande" id="lGo" type="submit">Entrar</button>
      <button class="enlace" id="lOlvido" type="button">He olvidado la contraseña</button>
      <p class="nota">Es la misma cuenta de Pokecallejero. Tu plan se sincroniza en todos tus dispositivos.</p>
    </form>`;
  $("#fLogin").onsubmit = async e => {
    e.preventDefault();
    ui.login.email = $("#lEmail").value;
    const b = $("#lGo"); b.disabled = true; b.textContent = "Entrando…";
    try { await store.entrar($("#lEmail").value, $("#lPw").value); ui.login.err = ""; }
    catch (x) { ui.login.err = errorAcceso(x); pintarLogin(); }
  };
  $("#lOlvido").onclick = async () => {
    const em = $("#lEmail").value.trim();
    ui.login.email = em;
    if (!em) { ui.login.err = "Escribe tu correo arriba."; return pintarLogin(); }
    try { await store.recuperar(em); ui.login.err = ""; ui.login.msg = `Te hemos enviado a ${em} un correo para crear una contraseña nueva. Mira también en «Spam».`; }
    catch (x) { ui.login.err = errorAcceso(x); }
    pintarLogin();
  };
}
function errorAcceso(e) {
  const c = e && e.code;
  return {"auth/invalid-credential": "Correo o contraseña incorrectos.", "auth/wrong-password": "La contraseña no es correcta.",
    "auth/user-not-found": "No hay ninguna cuenta con ese correo. Créala primero en Pokecallejero.",
    "auth/invalid-email": "Escribe un correo válido.", "auth/too-many-requests": "Demasiados intentos. Espera unos minutos.",
    "auth/network-request-failed": "No hay conexión."}[c] || `No se pudo entrar (${c || (e && e.message) || "error desconocido"}). Inténtalo de nuevo.`;
}

/* ---------- pintado general ---------- */
// Los desplegables abiertos siguen abiertos al repintar la misma pantalla.
function pantalla(html) {
  const v = $("#vista"), clave = d => d.querySelector("summary") ? d.querySelector("summary").textContent + "|" + [...v.querySelectorAll("details")].filter(x => x.querySelector("summary")?.textContent === d.querySelector("summary").textContent).indexOf(d) : "";
  const abiertos = v.dataset.v === ui.vista ? new Set([...v.querySelectorAll("details[open]")].map(clave)) : new Set();
  v.innerHTML = html; v.dataset.v = ui.vista;
  if (abiertos.size) v.querySelectorAll("details").forEach(d => { if (abiertos.has(clave(d))) d.open = true; });
}
// Animación de entrada: solo al navegar (nunca cuando se repinta porque ha llegado un dato). dir: 1 derecha, -1 izquierda, 0 sube.
const ORDEN = ["hoy", "semana", "temario", "progreso", "parque", "convocatorias", "ajustes"];
let tEntrada = null;
function entrar(dir = 0) {
  const v = $("#vista");
  clearTimeout(tEntrada);
  v.classList.remove("entra"); void v.offsetWidth;
  v.style.setProperty("--dx", dir * 28 + "px"); v.style.setProperty("--dy", dir ? "0px" : "14px");
  v.classList.add("entra");
  tEntrada = setTimeout(() => v.classList.remove("entra"), 900);
}
// Selector de apartados dentro de una pantalla.
const segmentos = (a, sel, ops) => `<div class="seg" role="tablist" style="--n:${ops.length};--i:${Math.max(0, ops.findIndex(o => o[0] === sel))}"><i class="seg-gota"></i>${ops.map(([k, t, n]) =>
  `<button role="tab" aria-selected="${k === sel}" class="${k === sel ? "on" : ""}" data-a="${a}" data-k="${k}">${t}${n ? `<em>${n}</em>` : ""}</button>`).join("")}</div>`;
let memoPrev = {k: null, v: null};
function prevs(hoy) {
  const k = hoy + JSON.stringify([st.dias, st.manual, st.materiales, st.semanas, st.ritmo, st.titulos]);
  if (memoPrev.k !== k) memoPrev = {k, v: E.previsiones(st, hoy)};
  return memoPrev.v;
}

function pintar() {
  if (!st || !listo) return;
  const hoy = HOY();
  const res = E.resumen(st, hoy);
  const rg = E.rango(res.total);
  $("#puntos").innerHTML = `<b>${res.total > 0 ? "+" : ""}${res.total}</b><span>${rg.icono} ${esc(rg.nombre)} ›</span>`;
  $("#puntos").onclick = () => abrirNiveles();
  $("#puntos").className = "puntos " + (res.total > 0 ? "pos" : res.total < 0 ? "neg" : "");
  document.querySelectorAll("nav.tabs button").forEach(b => b.classList.toggle("on", b.dataset.v === ui.vista));
  const iTab = ORDEN.indexOf(ui.vista), barraTabs = $("nav.tabs");
  barraTabs.classList.toggle("sin", iTab < 0 || iTab > 5); if (iTab >= 0 && iTab <= 5) barraTabs.style.setProperty("--i", iTab);
  const f = {hoy: vHoy, semana: vSemana, temario: vTemario, progreso: vProgreso, ajustes: vAjustes, convocatorias: vConvocatorias, parque: vParque}[ui.vista] || vHoy;
  badgeConv();
  pantalla(f(hoy, res));
  $("#vista").classList.remove("entra");
  enlazar();
  ui.marcado = null; ui.recien = null;
  if (ui.vista === "parque") montarParque();
  // Al empezar la semana (o si aún no está puesta) se pregunta el día libre y las clases de Luis.
  const mon = E.lunes(hoy);
  if (!st.semanas[mon] && !ui.modalSemana && !ui.cerradoSemana) abrirSemana(mon);
}

/* ---------- Hoy ---------- */
const botonLibre = fecha => fecha === HOY() ? `<div class="botones-tiempo centro-btns"><button class="btn temp" data-a="focoLibre">⏱ Temporizador libre</button></div><p class="nota centro">Para estudiar, callejero o clase de Luis cuando quieras: todo suma.</p>` : "";
function vHoy(hoy) {
  const fecha = ui.fecha || hoy;
  const d = E.dia(st, hoy, fecha);
  const rec = st.dias[fecha] || {};
  const futuro = fecha > hoy, antes = fecha < st.inicio;
  const nav = `<div class="navdia">
    <button class="ico" data-a="diaMenos" aria-label="Día anterior">‹</button>
    <div><h1>${fecha === hoy ? "Hoy" : fecha === E.sumaDias(hoy, -1) ? "Ayer" : fecha === E.sumaDias(hoy, 1) ? "Mañana" : cap(E.DIAS[d.dow])}</h1>
    <p class="sub">${cap(E.fechaLarga(fecha))}</p></div>
    <button class="ico" data-a="diaMas" aria-label="Día siguiente">›</button></div>
    ${fecha !== hoy ? `<button class="enlace centro" data-a="diaHoy">Volver a hoy</button>` : ""}`;
  let aviso = "";
  if (fecha === hoy && d.dow === 6 && !st.semanas[E.lunes(E.sumaDias(hoy, 1))])
    aviso = `<div class="aviso">Mañana empieza semana. <button class="btn peque" data-a="semanaSig">Elegir día libre y clases de Luis</button></div>`;
  if (fecha !== hoy) ui.anillo = 0;
  if (fecha === hoy) aviso = avisoCambios(hoy) + avisoPremio(hoy) + avisoConv() + aviso + camino(hoy);
  if (antes) return nav + `<div class="vacio"><p>El plan empieza el ${E.fechaLarga(st.inicio)}.</p></div>`;
  if (d.tipo === "libre") return nav + aviso + `<div class="libre"><div class="big">🌴</div><h2>Día libre</h2><p>Hoy no hay objetivos ni estudio: descansa de verdad. La puntuación no cambia.</p></div>` + botonLibre(fecha) + manana(hoy, fecha);

  const lista = E.listaObjetivos(st);
  const c = lista.map((_, i) => !!(rec.c && rec.c[i]));
  const cuentan = E.objetivosDelDia(d, st), N = cuentan.length;
  const hechos = cuentan.filter(i => c[i]).length;
  const p = E.puntosDia(d, rec, st);
  const chip = d.tipo === "luis" ? `<span class="chip luis">Clase de Luis</span>` : `<span class="chip ${d.materia}">${E.MATERIAS[d.materia]}</span>`;
  // Lo siguiente sin marcar de hoy: un toque te lleva a ello.
  const sig = fecha === hoy ? cuentan.find(i => !c[i]) : undefined;
  const nomSig = i => i === E.I_ESTUDIO ? (d.tipo === "luis" ? "Clase de Luis" : `Estudio de ${d.partes.map(x => E.MATERIAS[x.t].toLowerCase()).join(" y ")}`) : i === E.I_CALLE ? `Callejero · ${E.textoMin(d.minCal)}` : lista[i].t;
  const siguiente = sig === undefined ? "" : `<button class="siguiente" data-a="irObj" data-i="${sig}"><span>Lo siguiente</span><b>${esc(lista[sig].ic)} ${esc(nomSig(sig))}</b><i aria-hidden="true">↓</i></button>`;
  const p0 = typeof ui.anillo === "number" ? ui.anillo : 0; ui.anillo = hechos / N;
  // Mientras el día no acaba, no se da el punto por perdido.
  const enCurso = fecha === hoy && p < 0;
  const marcador = `<div class="marcador ${p > 0 ? "pos" : enCurso ? "curso" : p < 0 ? "neg" : "cero"} ${ui.marcado !== null && ui.marcado !== undefined && hechos === N ? "fiesta" : ""}">
    <div class="anillo" style="--p:${hechos / N};--p0:${p0}"><span>${hechos}/${N}</span></div>
    <div><b>${futuro ? "Aún no ha llegado" : p > 0 ? "🚒 ¡Turno completado! +1" : enCurso ? `Llevas ${hechos} de ${N}` : p < 0 ? "−1 punto" : "Se mantiene"}</b>
    <p>${futuro ? "Podrás marcar los objetivos ese día." : hechos === N ? "¡Todos hechos!" : hechos === N - 1 ? "Te falta 1: con todos sumas un punto." : enCurso ? `Te faltan ${N - hechos} para sumar el punto de hoy.` : `Te faltan ${N - hechos}. Si fallas 2 o más, restas un punto.`}${d.sinEstudio ? ` Hoy sin estudio: cuentan los otros ${N}.` : ""}</p>
    ${chip}</div></div>`;

  const items = lista.filter(o => E.activoEn(o, fecha)).map(o => {
    const i = o.i;
    let titulo = o.t, det = "";
    const lapiz = i === E.I_ESTUDIO || i === E.I_CALLE ? "" : `<button class="ico lapiz" data-a="editObj" data-i="${i}" aria-label="Cambiar o quitar este objetivo">✎</button>`;
    if (i === E.I_ESTUDIO) {
      if (d.tipo === "luis") {
        titulo = "Clase de Luis";
        const fc = E.minutosDia(rec).clase;
        det = `<p class="det">Hoy solo clase y callejero.</p>` + (fecha === hoy ? `<p class="det"><span class="acc-parte"><button class="btn peque temp" data-a="foco" data-t="clase">⏱ Temporizador</button>${fc ? ` <span class="nota">Llevas ${E.textoMin(fc)} de clase.</span>` : ""}</span></p>` : "");
      }
      else {
        titulo = `Estudio: ${d.partes.map(x => E.MATERIAS[x.t]).join(" y ")} · ${E.textoMin(d.min)}`;
        const real = rec.s && typeof rec.s.real === "number" ? rec.s.real : null;
        const fm = E.minutosDia(rec).est;
        det = (fecha === hoy && fm ? `<p class="det">⏱ Hoy llevas ${E.textoMin(fm)} de estudio.</p>` : "")
          + (rec.hastaAqui && !rec.s ? `<p class="det">📍 Ya marcaste hasta dónde llegaste hoy. Marca el estudio cuando acabes.</p>` : "")
          + (rec.s ? `<p class="det tardado">${real !== null ? `Has tardado <b>${E.textoMin(real)}</b> (previsto ${E.textoMin(d.min)})` : "¿Cuánto has tardado?"} <button class="enlace peque" data-a="tiempoReal" data-f="${fecha}" data-m="${real ?? d.min}">${real !== null ? "Cambiar" : "Apuntarlo"}</button></p>` : "") + planHTML(d);
      }
    }
    if (i === 4) {
      titulo = `Callejero · ${E.textoMin(d.minCal)}`;
      const url = st.callejeroUrl;
      // Distritos que estás estudiando (puedes marcar varios: se quedan hasta que los cambies). El día que marcas el
      // callejero se apunta lo que estudiaste.
      const sel = (rec.cal && rec.cal.length ? rec.cal : (st.calle && st.calle.sel) || []);
      det = `<p class="det">${sel.length ? `Estudiando: <b>${sel.map(esc).join(" · ")}</b>` : `Sugerencia: <b>${esc(d.foco)}</b>`}
        <button class="enlace peque" data-a="distritos" data-f="${fecha}">${sel.length ? "Cambiar distritos" : "Elegir distritos"}</button>
        ${fecha === hoy ? `<span class="acc-parte"><button class="btn peque temp" data-a="foco" data-t="callejero">⏱ Temporizador</button>${E.minutosDia(rec).cal ? ` <span class="nota">Llevas ${E.textoMin(E.minutosDia(rec).cal)}.</span>` : ""}</span>` : ""}
        ${url ? ` · <a href="${esc(url)}" target="_blank" rel="noopener">Abrir Pokecallejero</a>` : ""}</p>`;
    }
    if (!cuentan.includes(i)) return `<li class="obj nocuenta"><span class="tick fuera">–</span>
      <div class="txt"><span class="t"><span class="ic">${esc(o.ic)}</span>${esc(i === E.I_ESTUDIO ? (d.tipo === "luis" ? "Clase de Luis" : "Estudio") : "Callejero")}</span><p class="det">Hoy sin estudio (0 h): no cuenta para los puntos.</p></div></li>`;
    return `<li class="obj ${c[i] ? "ok" : ""} ${ui.marcado === i ? "recien" : ""}" data-obj="${i}">
      <button class="tick" data-tick="${i}" ${futuro ? "disabled" : ""} aria-pressed="${c[i]}" aria-label="${esc(titulo)}">
        <svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button>
      <div class="txt"><span class="t"><span class="ic">${esc(o.ic)}</span>${esc(titulo)}</span>${det}</div>${lapiz}</li>`;
  }).join("") + `<li class="obj nuevo"><button class="enlace" data-a="nuevoObj">➕ Añadir objetivo</button></li>`;
  const tiempo = `<div class="tiempo"><label>Tiempo ${fecha === hoy ? "de hoy" : "de este día"}:
    <select id="tiempoDia">${[["", `Normal (${E.textoMin(d.horasNormales)})`], ["0", "0 h (sin estudio)"], ["60", "1 h"], ["120", "2 h"], ["180", "3 h"]]
      .map(([v, t]) => `<option value="${v}" ${(d.horasCambiadas ? String(d.total) : "") === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>
    ${d.horasCambiadas ? `<span class="nota">Cambiado solo este día.</span>` : ""}</div>`;
  return nav + aviso + marcador + siguiente + (fecha === hoy ? tarjetaRepaso(hoy) : "") + `<ul class="objs">${items}</ul>` + botonLibre(fecha) + tiempo + manana(hoy, fecha);
}

const quieto = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- repaso espaciado ---------- */
function tarjetaRepaso(hoy) {
  const r = E.repasos(st, hoy, E.cupoRepasos(st, hoy));
  if (!r.todos.length) return "";
  const n = r.hoy.length;
  const mixto = E.tocaMixto(st, hoy) ? `<div class="repaso"><span class="rp-emo">📝</span><div><b>Test mixto de la semana</b><p>30 preguntas · 25 min · solo de los temas que ya has estudiado</p></div><button class="btn peque" data-a="apuntarTest">Apuntar</button></div>` : "";
  if (!n) return mixto + (r.hechosHoy ? `<div class="repaso hecho"><span class="rp-emo">🧠</span><div><b>Repaso de hoy hecho</b><p>${r.hechosHoy} ${r.hechosHoy === 1 ? "parte repasada" : "partes repasadas"}. ${r.pend.length ? `<button class="enlace peque" data-a="repasar">Repasar otra más</button>` : "Las demás te las pido cuando toque."}</p></div></div>` : "");
  const mem = r.hoy.filter(x => x.modo === "memoria").length, tst = new Set(r.hoy.filter(x => x.modo === "test").map(x => x.t + x.n)).size;
  return mixto + `<div class="repaso"><span class="rp-emo">🧠</span><div><b>Repaso de hoy · ${mem * E.MIN_REPASO + tst * 8} min</b>
    <p>${[mem ? `${mem} de memoria` : "", tst ? `${tst} con test` : ""].filter(Boolean).join(" + ")}: ${r.hoy.map(x => `T${x.n} ${esc(x.nombre)}`)[0]}${n > 1 ? ` y ${n - 1} más` : ""}</p></div><button class="btn peque" data-a="repasar">Empezar</button></div>`;
}
/* Resultado de un test hecho fuera de la app (oficiales, generados o mixtos). */
const TIPOS_TEST = [["oficial", "Oficial"], ["generado", "Generado"], ["mixto", "Mixto"]];
const formTest = x => `<div class="segm tres">${TIPOS_TEST.map(([k, t]) => `<button class="${x.tipo === k ? "on" : ""}" data-tt="${k}">${t}</button>`).join("")}</div>
  <div class="test-num">${[["ok", "Aciertos"], ["mal", "Fallos"], ["bl", "En blanco"]].map(([k, t]) => `<label><span>${t}</span><input type="number" inputmode="numeric" min="0" max="200" data-tn="${k}" value="${x[k] || ""}" placeholder="0"></label>`).join("")}</div>`;
function enlazarFormTest(box, x, cambia) {
  box.querySelectorAll("[data-tt]").forEach(b => b.onclick = () => { x.tipo = b.dataset.tt; box.querySelectorAll("[data-tt]").forEach(z => z.classList.toggle("on", z === b)); cambia(); });
  box.querySelectorAll("[data-tn]").forEach(i => i.oninput = () => { x[i.dataset.tn] = Math.max(0, Math.min(200, Math.round(+i.value) || 0)); cambia(); });
  cambia();
}
const totalTest = x => x.ok + x.mal + x.bl;
const idTest = () => "t" + Date.now().toString(36);
// Con los oficiales se empieza cuando el tema está entero: hay pocos y así miden de verdad.
const consejoTest = (t, n) => E.temaVisto(st, HOY(), t, n) ? "oficial" : "generado";
// k = "leg3" → test de ese tema; sin k → test mixto de varios temas.
function abrirTest(k) {
  const hoy = HOY(), temas = E.temasEstudiados(st, hoy), box = $("#modal");
  const t = k ? k.slice(0, 3) : null, n = k ? +k.slice(3) : null, flojos = new Set();
  const tm = k ? E.temas(st, t).find(z => z.n === n) : null;
  const x = {tipo: k ? consejoTest(t, n) : "mixto", ok: 0, mal: 0, bl: 0};
  box.hidden = false; box.dataset.cerrable = "1";
  box.querySelector(".hoja").innerHTML = `<div class="hoja-cab"><h2>📝 Apuntar un test</h2><button class="ico cerrar" data-m="cerrar" aria-label="Cerrar">✕</button></div>
    <p>${k ? `<b>${E.MATERIAS[t]} · Tema ${n}</b><br>${esc(tm ? tm.titulo : "")}` : `<b>Test de varios temas</b><br>Unas 30 preguntas mezcladas, solo de lo que ya has estudiado.`}</p>${formTest(x)}
    ${k || !temas.length ? "" : `<h3>¿En qué temas has fallado más?</h3><p class="nota">Una parte de cada uno vuelve a salir mañana.</p><div class="chips flojos">${temas.map(z => `<button data-fl="${z.k}">${z.t === "leg" ? "Leg." : "Esp."} ${z.n} · ${esc(z.titulo)}</button>`).join("")}</div>`}
    <p class="test-res" id="testRes"></p><div class="acciones"><button class="btn" data-m="ok">Guardar</button></div>`;
  const ok = box.querySelector("[data-m=ok]");
  enlazarFormTest(box, x, () => { const n = totalTest(x); ok.disabled = !n; box.querySelector("#testRes").textContent = n ? `${Math.round(E.pctTest(x) * 100)} % de aciertos en ${n} preguntas` : "Escribe tus aciertos y fallos."; });
  box.querySelectorAll("[data-fl]").forEach(b => b.onclick = () => { const f = b.dataset.fl; flojos.has(f) ? flojos.delete(f) : flojos.add(f); b.classList.toggle("on", flojos.has(f)); });
  box.querySelector("[data-m=cerrar]").onclick = () => { box.hidden = true; };
  ok.onclick = () => {
    if (!totalTest(x)) return;
    box.hidden = true;
    // Un test de un tema vale como repaso de las partes que ya tocaba repasar.
    const ids = k ? E.repasos(st, hoy).pend.filter(z => z.t === t && z.n === n).map(z => z.id) : [];
    guardar({...E.apuntarTest(st, hoy, idTest(), k ? {...x, t, n} : x, ids), ...(k ? {} : E.temasFlojos(st, hoy, [...flojos]))});
  };
}
function tarjetaTests(hoy) {
  const l = Object.values(st.tests).filter(Boolean);
  const boton = `<button class="btn peque" data-a="apuntarTest">📝 Apuntar test mixto</button>`;
  if (!l.length) return `<div class="tarjeta"><h3>📝 Tus test</h3><p class="nota">Haz tus test fuera y apunta aquí el resultado: verás en qué temas fallas. Los de un solo tema se apuntan en Temario.</p>${boton}</div>`;
  const pct = a => { const s = a.reduce((q, x) => ({ok: q.ok + x.ok, mal: q.mal + x.mal, bl: q.bl + x.bl}), {ok: 0, mal: 0, bl: 0}); return Math.round(E.pctTest(s) * 100); };
  const mes = l.filter(x => x.f > E.sumaDias(hoy, -30)), porTema = {};
  for (const x of l) if (x.t) (porTema[x.t + x.n] = porTema[x.t + x.n] || []).push(x);
  // De cada tema, sus 3 últimos test: lo de hace meses ya no dice cómo vas.
  const filas = Object.entries(porTema).map(([k, a]) => ({k, p: pct(a.sort((p, q) => q.f.localeCompare(p.f)).slice(0, 3)), tm: E.temas(st, k.slice(0, 3)).find(z => z.n === +k.slice(3))})).sort((a, b) => a.p - b.p).slice(0, 6);
  return `<div class="tarjeta"><h3>📝 Tus test</h3><div class="resumenSem">${TIPOS_TEST.map(([k, t]) => { const a = mes.filter(x => x.tipo === k); return `<div><b>${a.length ? pct(a) + " %" : "—"}</b><span>${t}${a.length ? ` · ${a.length}` : ""}</span></div>`; }).join("")}</div>
    <p class="nota">Aciertos de los últimos 30 días y cuántos test has hecho.</p>
    ${filas.length ? `<h4>Por tema, de peor a mejor</h4><ul class="cumple">${filas.map(f => `<li><span>${f.k.startsWith("leg") ? "Leg." : "Esp."} ${f.k.slice(3)} · ${esc(f.tm ? f.tm.titulo : "")}</span><span class="barra"><i style="width:${f.p}%"></i></span><b>${f.p} %</b></li>`).join("")}</ul>` : ""}
    <div class="acciones">${boton}</div></div>`;
}
const PISTAS = {
  leg: ["¿Qué regula y en qué artículos está?", "Plazos, mayorías, números y excepciones", "¿Quién es competente para qué?", "¿Con qué otra cosa te lo cambiaría el tribunal para que piques?"],
  esp: ["Definiciones y clasificación", "Cifras, unidades y valores límite", "Material que se usa y orden del procedimiento", "¿Con qué otra cosa te lo cambiaría el tribunal para que piques?"],
};
// Primero recordar sin mirar, después comprobar con el PDF y decir cómo ha ido: eso decide cuándo vuelve a salir.
function abrirRepaso(id) {
  const hoy = HOY(), r0 = E.repasos(st, hoy, E.cupoRepasos(st, hoy));
  const lista = id ? r0.todos.filter(x => x.id === id) : r0.hoy.length ? r0.hoy : r0.pend.slice(0, 1);
  // Un test es de todo el tema: las partes de ese tema que tocan con test van juntas en uno solo.
  const cola = [];
  for (const x of lista) {
    const y = x.modo === "test" && cola.find(z => z.modo === "test" && z.t === x.t && z.n === x.n);
    if (y) y.ids.push(x.id); else cola.push({...x, ids: [x.id]});
  }
  if (!cola.length) return;
  const box = $("#modal"), total = cola.length, res = [0, 0, 0];
  let i = 0, paso = 1, nota = "", modo = cola[0].modo;
  box.hidden = false; box.dataset.cerrable = "1";
  const cerrar = () => { box.hidden = true; };
  const cab = `<div class="hoja-cab"><h2>🧠 Repaso</h2><button class="ico cerrar" data-m="cerrar" aria-label="Cerrar">✕</button></div>`;
  const pon = html => {
    const h = box.querySelector(".hoja");
    h.innerHTML = cab + `<div class="rep-paso">${html}</div>`; h.scrollTop = 0;
    h.querySelectorAll("[data-m=cerrar]").forEach(b => b.onclick = cerrar);
  };
  const pintarR = () => {
    if (i >= total) {
      pon(`<div class="rep-fin"><div class="big">💪</div><h2>Repaso terminado</h2><p>${[["Te sabes", 2], ["Regular", 1], ["Han costado", 0]].filter(x => res[x[1]]).map(x => `${x[0]}: <b>${res[x[1]]}</b>`).join(" · ")}</p>
        <p class="nota">Lo que ha costado vuelve mañana. Lo que te sabes tarda más en salir.</p></div><div class="acciones"><button class="btn" data-m="cerrar">Hecho</button></div>`);
      return;
    }
    const x = cola[i], ant = x.rep;
    const quien = `<div class="rep-prog" aria-label="Parte ${i + 1} de ${total}">${cola.map((_, k) => `<i class="${k < i ? "ya" : k === i ? "aqui" : ""}"></i>`).join("")}</div>
      <span class="chip ${x.t}">${E.MATERIAS[x.t]} · Tema ${x.n}</span><h3 class="rep-tit">${esc(x.nombre)}</h3><p class="nota">${esc(x.titulo)}</p>`;
    const elige = `<div class="segm rep-modo"><button class="${modo === "memoria" ? "on" : ""}" data-modo="memoria">🧠 De memoria</button><button class="${modo === "test" ? "on" : ""}" data-modo="test">📝 Con test</button></div>`;
    const enlazaModo = () => box.querySelectorAll("[data-modo]").forEach(b => b.onclick = () => { if (modo !== b.dataset.modo) { modo = b.dataset.modo; pintarR(); } });
    const sigue = k => { res[k]++; i++; paso = 1; nota = ""; if (cola[i]) modo = cola[i].modo; pintarR(); };
    if (modo === "test") {
      const tipo = consejoTest(x.t, x.n), tx = {tipo, ok: 0, mal: 0, bl: 0};
      pon(`${quien}${elige}<p class="rep-orden">Haz <b>10 preguntas del tema ${x.n}</b> (unos 8 min). ${tipo === "oficial" ? "Mejor <b>oficiales</b>: ya tienes el tema entero." : "Mejor <b>generadas</b>, solo de lo que llevas visto: guarda las oficiales para cuando acabes el tema."}</p>
        ${ant && ant.nota ? `<p class="rep-fallo"><b>La última vez fallaste en:</b> ${esc(ant.nota)}</p>` : ""}${formTest(tx)}
        <label class="campo"><span>¿En qué has fallado? (te lo recuerdo la próxima vez)</span><input type="text" id="repNota" maxlength="200" placeholder="Ej.: confundo competencia estatal y autonómica"></label>
        <p class="test-res" id="testRes"></p><div class="acciones"><button class="btn" data-m="ok">Guardar resultado</button></div>`);
      const ok = box.querySelector("[data-m=ok]");
      enlazarFormTest(box, tx, () => {
        const n = totalTest(tx), p = E.pctTest(tx), d = E.siguienteRepaso(ant, E.notaTest(p)).dias;
        ok.disabled = !n;
        box.querySelector("#testRes").textContent = n ? `${Math.round(p * 100)} % de aciertos: vuelve ${d === 1 ? "mañana" : `en ${d} días`}` : "Escribe tus aciertos y fallos.";
      });
      box.querySelector("#repNota").oninput = e => { nota = e.target.value; };
      enlazaModo();
      ok.onclick = () => { if (!totalTest(tx)) return; guardar(E.apuntarTest(st, hoy, idTest(), {...tx, t: x.t, n: x.n}, x.ids, nota)); sigue(E.notaTest(E.pctTest(tx))); };
      return;
    }
    if (paso === 1) {
      pon(`${quien}${elige}<p class="rep-orden"><b>Sin mirar el PDF</b>, di en voz alta o escribe en un papel todo lo que recuerdes de esta parte.</p>
        <ul class="rep-pistas">${PISTAS[x.t].map(t => `<li>${t}</li>`).join("")}</ul>
        ${ant && ant.nota ? `<p class="rep-fallo"><b>La última vez fallaste en:</b> ${esc(ant.nota)}</p>` : ""}
        <div class="acciones"><button class="btn" data-m="ver">Ya está: comprobar</button></div>`);
      enlazaModo();
      box.querySelector("[data-m=ver]").onclick = () => { paso = 2; nota = (ant && ant.nota) || ""; pintarR(); };
      return;
    }
    const cuando = k => { const d = E.siguienteRepaso(ant, k).dias; return d === 1 ? "mañana" : `en ${d} días`; };
    pon(`${quien}<p class="rep-orden">Ahora <b>abre tu PDF y compara</b>.${x.ref ? ` <span class="ref">📄 ${esc(x.ref)}</span>` : ""}</p>
      <label class="campo"><span>¿Qué se te ha olvidado? (te lo recuerdo la próxima vez)</span><input type="text" id="repNota" maxlength="200" placeholder="Ej.: el plazo es de 15 días, no de 10" value="${esc(nota)}"></label>
      <p class="rep-preg">¿Cómo ha ido?</p>
      <div class="rep-notas">${[[0, "😓", "Me ha costado"], [1, "🙂", "Regular"], [2, "💪", "Me lo sé"]].map(([k, e, t]) => `<button data-r="${k}"><span>${e}</span><b>${t}</b><small>vuelve ${cuando(k)}</small></button>`).join("")}</div>`);
    box.querySelector("#repNota").oninput = e => { nota = e.target.value; };
    box.querySelectorAll("[data-r]").forEach(b => b.onclick = () => {
      const k = +b.dataset.r;
      guardar({repasos: Object.assign({}, ...x.ids.map(z => E.repasar(st, hoy, z, k, nota).repasos))});
      sigue(k);
    });
  };
  pintarR();
}
// Cuánto de lo estudiado está asentado (Progreso).
function tarjetaMemoria(hoy) {
  const r = E.repasos(st, hoy), n = k => r.todos.filter(x => x.nivel === k).length;
  if (!r.todos.length) return `<div class="tarjeta"><h3>🧠 Tu memoria</h3><p class="nota">Cuando termines tu primera parte del temario, aquí verás qué tienes asentado y qué toca repasar.</p></div>`;
  const niveles = [["nueva", "Sin repasar"], ["floja", "Floja"], ["marcha", "Asentándose"], ["solida", "Sólida"]];
  const flojas = r.todos.filter(x => x.nivel === "floja" || (x.rep && x.rep.nota && x.nivel !== "solida")).sort((a, b) => a.rep.r - b.rep.r || a.toca.localeCompare(b.toca)).slice(0, 4);
  return `<div class="tarjeta memoria"><h3>🧠 Tu memoria</h3>
    <p class="grande">${n("solida") ? `<b>${n("solida")} de ${r.todos.length}</b> partes estudiadas ya están sólidas.` : `Has estudiado <b>${r.todos.length}</b> ${r.todos.length === 1 ? "parte" : "partes"}. Repásalas para que no se olviden.`}</p>
    <div class="mem-barra" aria-hidden="true">${niveles.map(([k]) => n(k) ? `<i class="m-${k}" style="flex:${n(k)}"></i>` : "").join("")}</div>
    <ul class="mem-ley">${niveles.map(([k, t]) => `<li><i class="m-${k}"></i><b>${n(k)}</b> ${t}</li>`).join("")}</ul>
    ${flojas.length ? `<h4>Tus puntos flojos</h4><ul class="mem-flojas">${flojas.map(x => `<li><div><b>T${x.n} · ${esc(x.nombre)}</b>${x.rep.nota ? `<small>Fallaste en: ${esc(x.rep.nota)}</small>` : ""}</div><button class="btn peque sec" data-a="repasar" data-id="${x.id}">Repasar</button></li>`).join("")}</ul>` : ""}
    ${r.pend.length ? `<div class="mem-pie"><span class="nota">${r.pend.length === 1 ? "Te toca repasar 1 parte" : `Te toca repasar ${r.pend.length} partes`}, poco a poco: de 1 a ${E.REPASOS_DIA} al día según tu tiempo.</span><button class="btn peque" data-a="repasar">Repasar ahora</button></div>` : `<p class="nota">Hoy no te queda nada por repasar.</p>`}</div>`;
}

// Recompensas ganadas y aún sin cumplir.
function avisoPremio(hoy) {
  const total = E.resumen(st, hoy).total;
  const pend = E.RANGOS.filter(r => r.premio && total >= r.min && !(st.premios || {})[r.nombre]);
  if (!pend.length) return "";
  const r = pend[pend.length - 1];
  return `<div class="avisopremio"><span class="big">🎉</span><div><b>¡Has llegado a ${esc(r.nombre)}!</b><p>Te has ganado: <b>${esc(r.premio)}</b>${pend.length > 1 ? ` (y ${pend.length - 1} más sin cumplir)` : ""}.</p>
    <button class="btn peque" data-a="niveles">Ver recompensas</button></div></div>`;
}

// Novedades de tus convocatorias sin ver, con el enlace directo a cada documento.
// Novedades vistas: cada novedad se marca como vista por sí misma (antes se comparaba solo el día, y lo que la revisión
// encontraba después de entrar en Plazas ese mismo día se quedaba como «visto» sin haberlo visto).
const claveNov = x => { let h = 2166136261; for (const ch of String(x.id || x.url || x.texto || "")) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return "n" + (h >>> 0).toString(36); };
const baseNov = () => st.convVisto || E.sumaDias(HOY(), -7);
const esNueva = (x, leidas = st.convLeidas) => !(leidas || {})[claveNov(x)] && (x.fecha || "") >= baseNov();
const espanaAviso = c => (c.fin && c.fin >= HOY()) || c.fase === "bases";
// Novedades de una convocatoria: las de la revisión automática + las que la app ha encontrado en el tablón de la sede
// desde tu móvil (st.novedadesApp, guardadas en tu cuenta para verlas en todos tus dispositivos).
function misNovedades(c) {
  const urls = new Set((c.novedades || []).map(n => n.url));
  const app = Object.values((st && st.novedadesApp) || {}).filter(n => n && n.conv === c.id && !urls.has(n.url));
  return [...(c.novedades || []), ...app];
}
function todasNovedades() {
  if (!conv) return [];
  return [...conv.mias.flatMap(misNovedades), ...(conv.sevilla || []), ...conv.espana.filter(espanaAviso)];
}
function avisoConv() {
  if (!conv) return "";
  const nov = [...conv.mias.flatMap(c => misNovedades(c).filter(n => esNueva(n)).map(n => ({...n, conv: c.nombre.split(" · ")[0]}))),
    ...(conv.sevilla || []).filter(x => esNueva(x)).map(x => ({fecha: x.fecha, url: x.url, texto: x.titulo, conv: x.tipo === "Ayuntamiento" ? "Ayuntamiento de Sevilla · Recursos Humanos" : `BOP de Sevilla · ${x.org || "Sevilla"} · ${x.tipo}`})),
    // Todas las de bombero/a de turno libre de España que han salido desde la última vez.
    ...conv.espana.filter(c => espanaAviso(c) && esNueva(c)).map(c => ({fecha: c.fecha, url: c.url,
      texto: `${c.plazas ? c.plazas + " plaza" + (c.plazas > 1 ? "s" : "") + " · " : ""}${c.organismo || c.titulo}${c.fin ? ` · plazo hasta ${E.fechaLarga(c.fin, false)}` : " · bases publicadas"}`,
      conv: `Nueva convocatoria · ${c.provincia || "España"}`}))]
    .sort((a, b) => b.fecha.localeCompare(a.fecha));
  if (!nov.length) return "";
  return `<div class="avisoconv"><b>📢 Novedades de bombero/a</b><ul>${nov.slice(0, 6).map(n =>
    `<li><small>${esc(n.conv)} · ${E.fechaLarga(n.fecha, false)}</small>${n.url ? `<a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.texto)}</a>` : esc(n.texto)}</li>`).join("")}</ul>
    <button class="btn peque" data-a="verConv">Ver todo</button></div>`;
}

// «De aquí a tu plaza»: cuenta atrás a tu próxima cita, avance del temario, racha y frase del día.
function camino(hoy) {
  let cita = null;
  if (st.examen && st.examen >= hoy) cita = {fecha: st.examen, texto: "tu examen"};
  if (conv) for (const c of conv.mias) for (const f of c.fases) {
    // Solo fechas confirmadas: las previstas por academias o sindicatos no cuentan para la cuenta atrás.
    if (!f.hecho && f.fecha && f.fecha >= hoy && !/aprox|prevista|sin confirmar/i.test(f.texto) && (!cita || f.fecha < cita.fecha))
      cita = {fecha: f.fecha, texto: `${c.nombre.split(" · ")[0]}: ${f.texto.split(":")[0].toLowerCase()}`, aprox: /aprox|prevista|sin confirmar/i.test(f.texto)};
  }
  const q = {leg: E.cola(st, "leg"), esp: E.cola(st, "esp")}, pr = E.progreso(st, hoy);
  const tot = q.leg.tot[0] + q.esp.tot[0];
  const hecho1 = ["leg", "esp"].reduce((a, t) => a + q[t].items.filter(c => c.v === 1).reduce((b, c) => b + E.fraccion(pr.leg.h, c.id) * c.min, 0), 0);
  const pct = tot ? hecho1 / tot : 0;
  const res = E.resumen(st, hoy), dias = cita ? E.difDias(hoy, cita.fecha) : null;
  return `<div class="camino">
    <div class="cam-top"><span class="cam-tit">De aquí a tu plaza</span>${res.racha ? `<span class="racha">🔥 ${res.racha} ${res.racha === 1 ? "día" : "días"} seguidos</span>` : ""}</div>
    ${cita ? `<div class="cuenta"><b>${dias === 0 ? "¡Hoy!" : dias}</b><span>${dias === 0 ? "" : dias === 1 ? "día" : "días"}${cita.aprox ? " aprox." : ""}<br>para ${esc(cita.texto)}</span></div>`
      : `<p class="nota">Pon la fecha de tu examen en <button class="enlace" data-a="ajustes">Ajustes</button> para ver la cuenta atrás.</p>`}
    <div class="cam-barra"><div class="cam-et"><span>1.ª vuelta al temario</span><b>${Math.round(pct * 100)} %</b></div><span class="barra manguera"><i style="width:${Math.max(2, Math.round(pct * 100))}%"></i></span></div>
    <p class="frase">«${esc(E.fraseDelDia(hoy))}»</p></div>`;
}

// Aviso de cambios en el plan: novedades sin leer y cómo cambia la fecha de las vueltas.
function avisoCambios(hoy) {
  const eta = prevs(hoy)[0] || null;
  const nuevos = [...CAMBIOS.filter(c => !st.leidos[c.id]), ...st.cambios.filter(c => !st.leidos[c.id])];
  const cambiaEta = st.etaVista && eta && st.etaVista !== eta;
  if (!nuevos.length && !cambiaEta && st.etaVista) return "";
  const dd = cambiaEta ? E.difDias(st.etaVista, eta) : 0;
  const vel = !st.etaVista ? `Tu 1.ª vuelta completa: <b>${E.fechaLarga(eta)}</b>.` : cambiaEta
    ? `1.ª vuelta: <s>${E.fechaLarga(st.etaVista)}</s> → <b>${E.fechaLarga(eta)}</b> (${Math.abs(dd)} días ${dd > 0 ? "más tarde" : "antes"}).`
    : `La fecha de tu 1.ª vuelta no cambia: ${E.fechaLarga(eta)}.`;
  return `<div class="cambios"><b>Cambios en tu plan</b>${nuevos.length ? `<ul>${nuevos.slice(-2).reverse().map(c => `<li>${esc(c.texto)}</li>`).join("")}</ul>${nuevos.length > 2 ? `<details><summary>Ver ${nuevos.length - 2} anteriores</summary><ul>${nuevos.slice(0, -2).reverse().map(c => `<li>${esc(c.texto)}</li>`).join("")}</ul></details>` : ""}` : ""}
    <p>${vel}</p><button class="btn peque" data-a="leidoCambios" data-eta="${eta || ""}">Entendido</button></div>`;
}

function planHTML(d) {
  if (!d.plan || !d.plan.length) return "";
  return `<ol class="plan">${d.plan.map(it => {
    const sigue = it.desde > 0, corta = it.hasta < it.min;
    const estado = sigue && corta ? `del min ${it.desde} al ${it.hasta} de ${it.min}` : sigue ? `termina (te quedan ${it.mins} min)` : corta ? `empieza: ${it.mins} de ${it.min} min` : `${it.mins} min`;
    const cambio = d.partes.length > 1 && it.t !== d.plan[0].t && it === d.plan.find(z => z.t === it.t)
      ? `<li class="aviso-vuelta">Terminas la vuelta de ${E.MATERIAS[d.plan[0].t].toLowerCase()}: el resto del tiempo, ${E.MATERIAS[it.t].toLowerCase()}.</li>` : "";
    return cambio + `<li><span class="tt">${it.v > 1 ? it.v + ".ª vuelta · " : ""}Tema ${it.n} · ${esc(it.titulo)}</span>
      <span class="parte">${it.partes > 1 ? `Parte ${it.parte}/${it.partes}: ` : ""}${esc(it.nombre)}</span>${it.ref ? `<span class="ref">📄 ${esc(it.ref)}</span>` : ""}<span class="min">${estado}</span>${marcaHTML(it.id)}${d.fecha <= HOY() ? `<span class="acc-parte">${d.fecha === HOY() && !d.hecho ? `<button class="btn peque temp" data-a="foco" data-t="estudio" data-item="${it.id}">⏱ Temporizador</button>` : ""}<button class="btn peque sec" data-a="hastaAqui" data-f="${d.fecha}" data-id="${it.id}">📍 Me quedé aquí</button></span>` : ""}</li>`;
  }).join("")}</ol>`;
}

function manana(hoy, fecha) {
  const sig = E.sumaDias(fecha, 1);
  const d = E.dia(st, hoy, sig);
  let t = d.tipo === "libre" ? "Día libre" : d.tipo === "luis" ? `Clase de Luis y callejero (${d.minCal} min)` :
    `${d.partes.map(x => E.MATERIAS[x.t]).join(" y ")} ${E.textoMin(d.min)}: ${d.plan && d.plan[0] ? `Tema ${d.plan[0].n} · ${esc(d.plan[0].titulo)}` : ""} · callejero ${d.minCal} min`;
  return `<div class="manana"><span>${fecha === hoy ? "Mañana" : cap(E.fechaLarga(sig))}</span><p>${t}</p></div>`;
}

/* ---------- Semana ---------- */
function vSemana(hoy) {
  const mon = ui.semana || E.lunes(hoy);
  const cfg = E.semana(st, mon);
  const ds = E.dias(st, hoy, mon < st.inicio ? st.inicio : mon, E.sumaDias(mon, 6));
  const est = ds.filter(d => d.tipo === "estudio");
  const min = t => est.reduce((a, d) => a + d.partes.filter(x => x.t === t).reduce((b, x) => b + x.m, 0), 0);
  const cal = ds.reduce((a, d) => a + (d.minCal || 0), 0);
  const fin = E.sumaDias(mon, 6);
  const cab = `<div class="navdia"><button class="ico" data-a="semMenos" aria-label="Semana anterior">‹</button>
    <div><h1>Semana</h1><p class="sub">${E.fechaLarga(mon, false)} – ${E.fechaLarga(fin, false)}</p></div>
    <button class="ico" data-a="semMas" aria-label="Semana siguiente">›</button></div>
    <div class="tarjeta fila"><div><b>Libre:</b> ${E.DIAS[cfg.libre]} · <b>Clases de Luis:</b> ${cfg.luis.length ? cfg.luis.map(i => E.DIAS[i]).join(" y ") : "ninguna"}
    ${cfg.puesta ? "" : `<p class="nota">Sin confirmar: se usa la de la semana anterior.</p>`}</div>
    <button class="btn peque" data-a="editSemana" data-m="${mon}">${cfg.puesta ? "Cambiar" : "Elegir"}</button></div>
    <div class="resumenSem"><div><b>${E.textoMin(min("leg"))}</b><span>Legislación</span></div><div><b>${E.textoMin(min("esp"))}</b><span>Específico</span></div><div><b>${E.textoMin(cal)}</b><span>Callejero</span></div></div>`;
  const lista = ds.map(d => {
    const rec = st.dias[d.fecha];
    const p = d.fecha < hoy ? E.puntosDia(d, rec, st) : null;
    const cuentanD = E.objetivosDelDia(d, st);
    const hechos = rec && rec.c ? cuentanD.filter(i => rec.c[i]).length : 0;
    const pts = d.tipo === "libre" ? "" : d.fecha < hoy ? `<span class="pt ${p > 0 ? "pos" : p < 0 ? "neg" : "cero"}">${p > 0 ? "+1" : p < 0 ? "−1" : "0"}</span>` : d.fecha === hoy ? `<span class="pt hoy">${hechos}/${cuentanD.length}</span>` : "";
    const que = d.tipo === "libre" ? "Libre" : d.tipo === "luis" ? `Clase de Luis + callejero ${d.minCal} min` :
      `${d.partes.map(x => E.MATERIAS[x.t]).join(" y ")} ${E.textoMin(d.min)} + callejero ${d.minCal} min`;
    const temas = d.plan ? [...new Map(d.plan.map(x => [x.v + "-" + x.n, x])).values()].map(x => `${x.v > 1 ? x.v + ".ª v. · " : ""}T${x.n} ${esc(x.titulo)}`).join(" · ") : "";
    return `<li class="dia ${d.tipo} ${d.partes && d.partes[0] ? "m-" + d.partes[0].t : ""} ${d.fecha === hoy ? "hoy" : ""}" data-a="verDia" data-f="${d.fecha}">
      <div class="dn"><b>${E.DIAS_CORTO[d.dow]}</b><span>${+d.fecha.slice(8)}</span></div>
      <div class="dq"><span class="t">${que}</span>${temas ? `<span class="s">${temas}</span>` : ""}</div>${pts}</li>`;
  }).join("");
  return cab + `<ul class="semana">${lista}</ul>`;
}

/* ---------- Temario ---------- */
function vTemario(hoy) {
  const pr = E.progreso(st, hoy), h = pr.leg.h, tiempos = E.tiemposTema(st, hoy), rep = E.repasos(st, hoy).pend;
  const seg = ui.segTem || (E.dia(st, hoy, hoy).materia === "esp" ? "esp" : "leg");
  const bloque = t => {
    const p = pr[t], v = p.vuelta, ts = E.temas(st, t), q = E.cola(st, t);
    const lista = ts.map(tm => {
      const cs = q.items.filter(c => c.v === v && c.n === tm.n);
      const tot = cs.reduce((a, c) => a + c.min, 0) || 1, hechoMin = cs.reduce((a, c) => a + E.fraccion(h, c.id) * c.min, 0);
      const pct = hechoMin / tot, est = pct >= 0.999 ? "hecho" : pct > 0.001 ? "curso" : "pend";
      const k = t + tm.n, abierto = ui.abierto[k], visto = E.temaVisto(st, hoy, t, tm.n);
      const subidos = st.materiales[k] || [];
      const toca = rep.filter(x => x.t === t && x.n === tm.n).length;
      const partes = abierto ? `<ul class="partes">${cs.map(c => {
        const f = E.fraccion(h, c.id), e = f >= 0.999 ? "hecho" : f > 0.001 ? "curso" : "pend";
        return `<li class="${e}"><span>${c.partes > 1 ? c.parte + ". " : ""}${esc(c.nombre)}${c.ref ? `<small class="ref">📄 ${esc(c.ref)}</small>` : ""}</span><span class="m">${c.min} min</span>
          ${marcaHTML(c.id)}<span class="botones"><button class="enlace peque" data-a="hastaAqui" data-t="${t}" data-id="${c.id}">📍 Me quedé aquí</button><button class="enlace peque" data-a="irA" data-t="${t}" data-id="${c.id}">Empezar aquí</button>
          ${v === 1 ? `<button class="enlace peque" data-a="noEntra" data-t="${t}" data-n="${tm.n}" data-key="${esc(c.key)}" data-v="1">No entra</button>` : ""}</span></li>`;
      }).join("")}</ul>
      ${(() => { const fuera = tm.todas.filter(x => !tm.partes.includes(x));
        return fuera.length ? `<ul class="subidos fuera-lista"><li><b>No entran:</b></li>${fuera.map(x => `<li>${esc(x.nombre)} <button class="enlace peque" data-a="noEntra" data-t="${t}" data-n="${tm.n}" data-key="${esc(x.key)}" data-v="0">Volver a meter</button></li>`).join("")}</ul>` : ""; })()}
      <div class="acc-tema"><button class="btn peque sec" data-a="visto" data-t="${t}" data-n="${tm.n}" data-v="${visto ? 0 : 1}">${visto ? "Quitar «visto»" : "Marcar como visto"}</button>
        <button class="btn peque sec" data-a="tiempoTema" data-k="${k}|${v}" data-m="${Math.round(tiempos[`${k}|${v}`] || 0)}">⏱ Corregir el tiempo</button>
        <button class="btn peque sec" data-a="apuntarTest" data-k="${k}">📝 Apuntar test</button>
        ${botonSubir(t, tm.n)}</div>
      ${subidos.length ? `<ul class="subidos">${subidos.map((d, i) => `<li>📎 ${esc(d.doc)} <small>(${d.pal.length} págs., subido el ${E.fechaLarga(d.t, false)})</small> <button class="enlace peque" data-a="quitarPdf" data-k="${k}" data-i="${i}">Quitar</button></li>`).join("")}</ul>` : ""}
      ${t === "esp" && tm.n > 33 ? `<button class="enlace peque" data-a="renombrar" data-k="${k}">Cambiar el título de este tema</button>` : ""}
      <p class="contenido">${tm.material.length ? `<b>Tu material:</b> ${esc(tm.material.join(" · "))}<br>` : "<b>Sin material todavía:</b> partes según el decreto.<br>"}${esc(tm.contenido)}</p>` : "";
      return `<li class="tema ${est} ${abierto ? "abierto" : ""} ${ui.recien === k ? "recien" : ""}"><button class="cab" data-a="abrirTema" data-k="${k}" aria-expanded="${!!abierto}">
        <span class="num">${est === "hecho" ? "✓" : tm.n > 33 && t === "esp" ? "S" + (tm.n - 33) : tm.n}</span><span class="nom">${est === "hecho" ? `${tm.n}. ` : ""}${esc(tm.titulo)}${tm.material.length ? ` <span class="pdf" title="Con tu material">📄</span>` : ""}${visto && v === 1 ? ` <span class="chip visto">visto</span>` : ""}${(() => {
          const tt = Math.round(tiempos[`${k}|${v}`] || 0);
          // Minutos de estudio de este tema en esta vuelta (temporizador, temporizador libre y días marcados).
          const mins = n => `${n} min${n >= 60 ? ` (${E.textoMin(n)})` : ""}`;
          if (est === "hecho") return `<span class="tiempo-tema fin">✓ ${tt > 0 ? `Terminado en ${mins(tt)} de estudio` : "Terminado · sin tiempo apuntado"}</span>`;
          return tt > 0 ? `<span class="tiempo-tema">⏱ Llevas ${mins(tt)} de estudio</span>` : "";
        })()}${toca ? `<span class="tiempo-tema toca">🧠 ${toca} ${toca === 1 ? "parte" : "partes"} por repasar</span>` : ""}</span>
        <span class="pct">${est === "pend" ? "" : `<b>${Math.round(pct * 100)} %</b>`}<span class="barra"><i style="width:${Math.round(pct * 100)}%"></i></span></span><span class="flecha" aria-hidden="true">›</span></button>${partes}</li>`;
    }).join("");
    const sin = t === "esp" ? E.temasSinMaterial(st) : [];
    return `<section class="bloque"><div class="bcab"><h2>${E.MATERIAS[t]}</h2><span>${v}.ª vuelta · ${Math.round(p.pctVuelta * 100)} %</span></div>
      <div class="barra gruesa"><i style="width:${Math.round(p.pctVuelta * 100)}%"></i></div>
      ${p.actual ? `<p class="nota">Vas por: Tema ${p.actual.n} · ${esc(p.actual.nombre)}</p>` : ""}
      <ul class="temas">${lista}</ul>
      ${sin.length ? `<h3 class="fuera">Sin PDF: fuera de la vuelta (${sin.length})</h3><p class="nota">Cuando subas su PDF, el tema entra en la vuelta y el plan se recalcula.</p>
        <ul class="temas sin">${sin.map(x => `<li class="tema pend"><div class="cab"><span class="num">${x.n > 33 ? "S" + (x.n - 33) : x.n}</span><span class="nom">${esc(x.titulo)}</span>${botonSubir("esp", x.n)}</div></li>`).join("")}</ul>` : ""}
    </section>`;
  };
  return `<h1>Temario</h1><p class="sub">${esc(FUENTE)}</p>
    <details class="ayuda"><summary>¿Cómo funciona?</summary><p class="nota">Toca un tema para ver sus partes. «Empezar aquí» coloca el plan en esa parte; «Marcar como visto» saca el tema de la 1.ª vuelta. Con «Subir PDF» añades material y la vuelta se recalcula.</p></details>
    ${segmentos("segTem", seg, ["leg", "esp"].map(t => [t, `${E.MATERIAS[t]} · ${Math.round(pr[t].pctVuelta * 100)} %`]))}
    ${ui.subiendo ? `<div class="aviso">${esc(ui.subiendo)}</div>` : ""}
    ${bloque(seg)}`;
}
const botonSubir = (t, n) => `<label class="btn peque subir">Subir PDF<input type="file" accept="application/pdf" hidden data-subir="${t}${n}"></label>`;

// Lee un PDF en el navegador (pdf.js) y cuenta las palabras de cada página.
let pdfjs = null;
async function cargarPdfjs() {
  if (pdfjs) return pdfjs;
  await new Promise((ok, ko) => { const s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"; s.onload = ok; s.onerror = ko; document.head.appendChild(s); });
  pdfjs = window.pdfjsLib;
  pdfjs.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  return pdfjs;
}
async function palabrasPdf(file) {
  const lib = await cargarPdfjs();
  const pdf = await lib.getDocument({data: await file.arrayBuffer()}).promise;
  const pal = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const tc = await (await pdf.getPage(i)).getTextContent();
    pal.push(tc.items.map(x => x.str).join(" ").split(/\s+/).filter(Boolean).length);
    if (i % 10 === 0) { ui.subiendo = `Leyendo «${file.name}»: página ${i} de ${pdf.numPages}…`; pintar(); }
  }
  return pal;
}
async function subirPdf(k, file) {
  const t = k.startsWith("leg") ? "leg" : "esp", n = +k.slice(3);
  const ritmo = prompt(`¿Cómo vas a estudiar «${file.name}»?\n1 = a fondo (como la Constitución)\n2 = normal, lo subrayado\n3 = lectura rápida o consulta`, "2");
  if (ritmo === null) return;
  const wpm = {1: 40, 2: t === "leg" ? 65 : 70, 3: 130}[ritmo.trim()] || 70;
  try {
    ui.subiendo = `Leyendo «${file.name}»…`; pintar();
    const pal = await palabrasPdf(file);
    const hoy = HOY(), antes = prevs(hoy)[0] || null;
    const doc = file.name.replace(/\.pdf$/i, "").replace(/[_]+/g, " ").trim().slice(0, 80);
    const lista = [...(st.materiales[k] || []), {id: Date.now().toString(36), doc, wpm, pal, t: hoy}];
    const despues = E.previsiones(E.completar({...st, materiales: {...st.materiales, [k]: lista}}), hoy)[0] || null;
    const mins = E.partesDePdf({doc, wpm, pal}).reduce((a, x) => a + x.min, 0);
    const texto = `Añadido «${doc}» al tema ${n} de ${E.MATERIAS[t].toLowerCase()} (${pal.length} págs., ${E.textoMin(mins)} en la 1.ª vuelta).`;
    ui.subiendo = null;
    await guardar({materiales: {[k]: lista}, cambios: [...st.cambios, {id: "u" + Date.now().toString(36), fecha: hoy, texto, antes, despues}]});
  } catch (e) {
    ui.subiendo = "No se pudo leer el PDF. Prueba con otro archivo o con conexión."; pintar();
  }
}

/* ---------- Progreso ---------- */
function vProgreso(hoy, res) {
  const prev = prevs(hoy);
  const pr = E.progreso(st, hoy);
  const semanas = prev[0] ? Math.ceil(E.difDias(hoy, prev[0]) / 7) : null;
  let retraso = "";
  if (st.base && st.base.v1 && prev[0]) {
    const dd = E.difDias(st.base.v1, prev[0]);
    retraso = dd > 3 ? `<p class="mal">Vas ${dd} días por detrás del plan del ${E.fechaLarga(st.base.desde, false)}: lo que no marcas se recoloca en los días siguientes.</p>`
      : dd < -3 ? `<p class="bien">Vas ${-dd} días por delante del plan.</p>` : `<p class="bien">Vas al día con el plan.</p>`;
  }
  const examen = st.examen ? (() => {
    const n = prev.filter(f => f && f <= st.examen).length;
    const dias = E.difDias(hoy, st.examen);
    return `<div class="tarjeta"><h3>Examen: ${E.fechaLarga(st.examen)} <span class="nota">(${dias} días)</span></h3>
      <p>Al ritmo actual llegas con <b>${n} ${n === 1 ? "vuelta" : "vueltas"}</b> completas. ${n >= 3 ? "Es un ritmo de aprobado con plaza." : n === 2 ? "Bien, pero lo competitivo son 3 vueltas: prueba el ritmo intenso en Ajustes." : "Necesitas subir el ritmo: mira Ajustes."}</p></div>`;
  })() : `<div class="tarjeta"><p>Pon la fecha del examen en <button class="enlace" data-a="ajustes">Ajustes</button> para saber con cuántas vueltas llegas.</p></div>`;
  const vueltas = prev.map((f, i) => `<li><b>${i + 1}.ª vuelta</b><span>${f ? E.fechaLarga(f) : "—"}</span></li>`).join("");
  // Gráfica de puntos acumulados.
  const graf = grafica(res.hist);
  // Calendario de las últimas 8 semanas.
  const l0 = E.lunes(st.inicio), desde = E.sumaDias(E.lunes(hoy), -49) > l0 ? E.sumaDias(E.lunes(hoy), -49) : l0;
  let cal = "";
  for (let f = desde; f <= E.sumaDias(E.lunes(hoy), 6); f = E.sumaDias(f, 1)) {
    const x = res.hist.find(z => z.fecha === f);
    const cls = f < st.inicio ? "fuera" : f >= hoy ? (f === hoy ? "hoy" : "fut") : x.tipo === "libre" ? "libre" : x.p > 0 ? "pos" : x.p < 0 ? "neg" : "cero";
    const est = {pos: "+1", neg: "−1", cero: "0"}[cls] || "";
    cal += cls === "fuera" || cls === "fut" ? `<i class="${cls}"></i>` : `<button class="${cls === "libre" ? "descanso" : cls}" data-a="verDia" data-f="${f}" aria-label="${E.fechaLarga(f)}: ${est || (cls === "hoy" ? "hoy" : "día libre")}">${est || (cls === "hoy" ? "hoy" : "")}</button>`;
  }
  const obj = E.listaObjetivos(st).filter(o => E.activoEn(o, hoy)).map(({t, i}) => `<li><span>${esc(i === E.I_ESTUDIO ? "Estudio del día / clase" : t)}</span><span class="barra"><i style="width:${Math.round(res.cumple[i] * 100)}%"></i></span><b>${Math.round(res.cumple[i] * 100)} %</b></li>`).join("");
  const rg = E.rango(res.total);
  const rangoHTML = `<div class="tarjeta rango"><div class="rg-ic">${rg.icono}</div><div><span class="nota">Tu rango</span><h3>${esc(rg.nombre)}</h3>
    ${rg.sig ? `<span class="barra"><i style="width:${Math.round(rg.pct * 100)}%"></i></span><p class="nota">Te ${rg.faltan === 1 ? "falta 1 punto" : `faltan ${rg.faltan} puntos`} para <b>${esc(rg.sig.nombre)}</b> ${rg.sig.icono}</p>` : `<p class="nota">Rango máximo. ¡Ya eres Intendente!</p>`}
    <button class="enlace peque" data-a="niveles">Ver todos los niveles y recompensas</button></div></div>`;
  return `<h1>Progreso</h1>${rangoHTML}
    <div class="kpis"><div><b class="${res.total > 0 ? "pos" : res.total < 0 ? "neg" : ""}">${res.total > 0 ? "+" : ""}${res.total}</b><span>Puntos</span></div>
      <div><b>${res.racha}</b><span>Racha de +1</span></div><div><b>${res.mejor}</b><span>Mejor racha</span></div></div>
    ${tarjetaMemoria(hoy)}
    ${tarjetaTests(hoy)}
    <div class="tarjeta"><h3>Vuelta al temario</h3>
      ${prev[0] ? `<p class="grande">Terminas la 1.ª vuelta el <b>${E.fechaLarga(prev[0])}</b>${semanas ? ` (en ${semanas} semanas)` : ""}.</p>` : ""}
      ${retraso}
      <div class="dos"><div><span>Legislación</span><b>${pr.leg.vuelta}.ª vuelta · ${Math.round(pr.leg.pctVuelta * 100)} %</b><span class="barra"><i style="width:${Math.round(pr.leg.pctVuelta * 100)}%"></i></span></div>
      <div><span>Específico</span><b>${pr.esp.vuelta}.ª vuelta · ${Math.round(pr.esp.pctVuelta * 100)} %</b><span class="barra"><i style="width:${Math.round(pr.esp.pctVuelta * 100)}%"></i></span></div></div>
      <ul class="vueltas">${vueltas}</ul>
      <p class="nota">Ritmo ${E.RITMOS[st.ritmo].nombre.toLowerCase()}. Un día legislación y otro específico; cuando una materia acaba la vuelta, todos los días son de la otra hasta que la acaba también, y empieza la siguiente vuelta de las dos. Se calcula con la semana tipo actual y suponiendo que cumples el plan desde hoy.</p></div>
    ${ritmoReal()}
    ${examen}
    <div class="tarjeta"><h3>Puntos acumulados</h3>${graf}</div>
    <div class="tarjeta"><h3>${E.difDias(desde, E.lunes(hoy)) >= 49 ? "Últimas 8 semanas" : "Calendario"}</h3><div class="cal">${E.DIAS_CORTO.map(x => `<b>${x}</b>`).join("")}${cal}</div>
      <p class="leyenda"><i class="descanso"></i>Día libre · toca un día para verlo</p></div>
    <div class="tarjeta"><h3>Cumplimiento de cada objetivo</h3><ul class="cumple">${obj}</ul></div>
    <details class="tarjeta"><summary>Historial de cambios del plan</summary><ul class="historial">${[...CAMBIOS, ...st.cambios].slice().reverse().map(c =>
      `<li><small>${E.fechaLarga(c.fecha, false)}</small> ${esc(c.texto)}${c.antes && c.despues && c.antes !== c.despues ? ` <span class="nota">1.ª vuelta: ${E.fechaLarga(c.antes, false)} → ${E.fechaLarga(c.despues, false)}</span>` : ""}</li>`).join("")}</ul></details>`;
}
function ritmoReal() {
  const c = E.calibracion(st);
  const txt = t => {
    const r = c[t], n = c.registros[t];
    if (!n) return `<li><b>${E.MATERIAS[t]}:</b> aún sin datos. Apunta lo que tardas al marcar el estudio.</li>`;
    const pct = Math.round((r - 1) * 100);
    return `<li><b>${E.MATERIAS[t]}:</b> ${Math.abs(pct) < 3 ? "vas justo a lo previsto" : pct > 0 ? `tardas un ${pct} % más de lo previsto` : `vas un ${-pct} % más rápido de lo previsto`} <span class="nota">(${E.textoMin(n)} registrados)</span></li>`;
  };
  return `<div class="tarjeta"><h3>Tu ritmo real</h3><ul class="vueltas sinlinea">${txt("leg")}${txt("esp")}</ul>
    <p class="nota">Las vueltas se recalculan con estos ritmos: cuanto más apuntes, más se ajustan.</p></div>`;
}
// Puntos día a día: línea con el valor final a la vista; al tocarla o pasar por encima, el día y su valor.
function grafica(hist) {
  const v = hist.map(x => x.acum);
  if (v.length < 2) return `<p class="nota">La gráfica aparece cuando lleves un par de días.</p>`;
  const W = 320, H = 110, min = Math.min(0, ...v), max = Math.max(1, ...v);
  const x = i => (i / (v.length - 1)) * W, y = n => H - 8 - ((n - min) / (max - min)) * (H - 16);
  const d = v.map((n, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(n).toFixed(1)}`).join("");
  const u = v.length - 1, sg = n => (n > 0 ? "+" : "") + n;
  return `<div class="graf-caja" data-graf="${esc(JSON.stringify(hist.map((h, i) => [E.fechaLarga(h.fecha, false), sg(v[i]), +(y(v[i]) / H * 100).toFixed(1)])))}">
    <div class="graf-lienzo"><svg class="graf" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="De ${sg(v[0])} a ${sg(v[u])} puntos"><path class="area" d="${d}L${W},${y(min)}L0,${y(min)}Z"/><line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" class="cero"/><path class="linea" pathLength="1" d="${d}"/></svg>
    <i class="graf-punto" style="left:100%;top:${y(v[u]) / H * 100}%"></i></div><output class="graf-val">${sg(v[u])} · ${E.fechaLarga(hist[u].fecha, false)}</output></div>
    <div class="graf-eje"><span>${E.fechaLarga(hist[0].fecha, false)}</span><span>${E.fechaLarga(hist[u].fecha, false)}</span></div>`;
}
function enlazarGrafica() {
  const c = document.querySelector("[data-graf]"); if (!c) return;
  const ps = JSON.parse(c.dataset.graf), pt = c.querySelector(".graf-punto"), out = c.querySelector("output");
  const pon = i => { const q = ps[i]; pt.style.left = i / (ps.length - 1) * 100 + "%"; pt.style.top = q[2] + "%"; out.textContent = `${q[1]} · ${q[0]}`; };
  c.onpointermove = c.onpointerdown = e => { const b = c.getBoundingClientRect(); pon(Math.max(0, Math.min(ps.length - 1, Math.round((e.clientX - b.left) / b.width * (ps.length - 1))))); };
  c.onpointerleave = () => pon(ps.length - 1);
}

/* ---------- Convocatorias ---------- */
// data/convocatorias.json lo actualiza cada mañana la tarea de GitHub (scripts/convocatorias.py).
let conv = null, convCargando = false;
async function cargarConv() {
  if (convCargando) return;
  convCargando = true;
  try {
    const r = await fetch("data/convocatorias.json?t=" + Math.floor(Date.now() / 600000), {cache: "no-cache"});
    if (r.ok) { conv = await r.json(); if (ui.vista === "convocatorias") ui.marcarLeidas = true; }
  } catch (e) {}
  convCargando = false;
  pintar();
}

const ANDALUCIA = /almer[ií]a|c[aá]diz|c[oó]rdoba|granada|huelva|ja[eé]n|m[aá]laga|sevilla/i;
// Lo nuevo de cada apartado de Plazas. Solo se da por visto el apartado que se abre.
function novPorApartado(leidas) {
  const n = l => l.filter(x => esNueva(x, leidas)).length;
  return conv ? {mias: n(conv.mias.flatMap(misNovedades)), sevilla: n(conv.sevilla || []), espana: n(conv.espana.filter(espanaAviso))} : {mias: 0, sevilla: 0, espana: 0};
}
function novedadesSinVer() {
  if (!conv) return 0;
  return todasNovedades().filter(x => esNueva(x)).length;
}
function badgeConv() {
  const b = $("#badgeConv"); if (!b) return;
  const n = ui.vista === "convocatorias" ? 0 : novedadesSinVer();
  b.hidden = !n; b.textContent = n;
}
function vConvocatorias(hoy) {
  if (!conv) { cargarConv(); return `<h1>Convocatorias</h1><div class="vacio"><p>Cargando…</p></div>`; }
  const seg = ui.segConv || "mias";
  // Lo nuevo se resalta en esta visita (con lo visto antes de entrar) y queda marcado como visto para la próxima.
  const leidasAntes = ui.convLeidasAntes || st.convLeidas || {};
  const nueva = x => esNueva(x, leidasAntes);
  if (ui.marcarLeidas) {
    ui.marcarLeidas = false;
    const nuevas = (seg === "mias" ? conv.mias.flatMap(misNovedades) : seg === "sevilla" ? conv.sevilla || [] : conv.espana.filter(espanaAviso)).filter(x => esNueva(x));
    // convVisto es solo la fecha desde la que se miran novedades y ya no avanza: si avanzara, lo publicado con fecha
    // anterior y encontrado después de entrar no avisaría nunca.
    if (nuevas.length || !st.convVisto) setTimeout(() => guardar({...(st.convVisto ? {} : {convVisto: baseNov()}), ...(nuevas.length ? {convLeidas: Object.fromEntries(nuevas.map(x => [claveNov(x), hoy]))} : {})}), 0);
  }
  const fecha = f => f ? E.fechaLarga(f, false) + (f.slice(0, 4) !== String(new Date().getFullYear()) ? "" : "") : "pendiente";
  const mias = conv.mias.map(c => {
    const nov = misNovedades(c).sort((a, b) => b.fecha.localeCompare(a.fecha));
    const fases = c.fases.map(f => `<li class="${f.hecho ? "hecho" : ""}"><span>${f.hecho ? "✓" : "○"}</span><span class="f">${f.fecha ? E.fechaLarga(f.fecha, false) : "pendiente"}</span><span>${f.url ? `<a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.texto)}</a>` : esc(f.texto)}</span></li>`).join("");
    return `<div class="conv"><span class="estado">${esc(c.estado)}</span><h3>${esc(c.nombre)}</h3>
      <p class="meta">${esc(c.lugar)} · ${esc(c.plazas)} · ${esc(c.sistema)}</p>
      <ul class="fases">${fases}</ul>
      ${nov.length ? `<b class="small">Novedades</b><ul class="novedades">${nov.map(n => `<li class="${nueva(n) ? "nueva" : ""}"><small>${E.fechaLarga(n.fecha, false)}</small> ${n.url ? `<a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.texto)}</a>` : esc(n.texto)}</li>`).join("")}</ul>` : ""}
      ${(c.tablon || []).map(tb => `<p class="nota tablon-estado">${(conv.tablones || {})[tb.url] === "ok"
        ? `✅ ${esc(tb.nombre)}: revisado automáticamente.`
        : `⚠️ ${esc(tb.nombre)}: la sede no permite la revisión automática desde fuera de España. Algunas listas salen también en el BOP de Sevilla (ese sí se revisa cada hora), pero las notas, plantillas y listas de aprobados pueden salir solo aquí: ábrelo de vez en cuando.`}
        <a class="btn peque sec" href="${esc(tb.url)}" target="_blank" rel="noopener">Abrir el tablón</a></p>`).join("")}
      <details><summary>Más información</summary><p class="nota">${esc(c.resumen)}</p><p class="nota">${esc(c.aviso || "")}</p></details>
      <div class="enlaces">${c.enlaces.map(e => `<a href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.texto)}</a>`).join("")}</div></div>`;
  }).join("");
  const f = ui.filtroConv || "todas";
  // Si unas bases del BOJA ya tienen anuncio en el BOE del mismo organismo, se queda solo el del BOE (que trae el plazo).
  const boe = conv.espana.filter(c => c.fuente !== "BOJA");
  const lugar = c => ((c.organismo || "").split(/\s+/).pop() || "").toLowerCase();
  const yaEnBoe = c => boe.some(b => lugar(c).length > 3 && (b.organismo || "").toLowerCase().includes(lugar(c)) && (b.fecha || "") >= (c.fecha || ""));
  let lista = conv.espana.filter(c => c.fuente !== "BOJA" || !yaEnBoe(c))
    .map(c => ({...c, abierta: !!(c.fin && c.fin >= hoy), bases: c.fase === "bases"}));
  if (f === "abiertas") lista = lista.filter(c => c.abierta);
  if (f === "bases") lista = lista.filter(c => c.bases);
  if (f === "andalucia") lista = lista.filter(c => ANDALUCIA.test(c.provincia || "") || ANDALUCIA.test(c.organismo));
  const prio = c => c.abierta ? 2 : c.bases ? 1 : 0;
  lista.sort((a, b) => (prio(b) - prio(a)) || (b.fecha || "").localeCompare(a.fecha || ""));
  const espana = lista.map(c => {
    const quedan = c.abierta ? E.difDias(hoy, c.fin) : null;
    const estado = c.abierta ? `Plazo abierto: quedan ${quedan} ${quedan === 1 ? "día" : "días"} (hasta el ${E.fechaLarga(c.fin, false)})`
      : c.bases ? "Bases publicadas: el plazo se abre cuando salga en el BOE" : `Plazo cerrado${c.fin ? " el " + E.fechaLarga(c.fin, false) : ""}`;
    return `<div class="conv"><span class="estado ${c.abierta ? "abierta" : c.bases ? "" : "cerrada"}">${estado}</span>
      <h3>${esc(c.organismo)}${c.provincia && !c.organismo.includes(c.provincia) ? ` (${esc(c.provincia)})` : ""}</h3>
      <p class="meta">${c.plazas ? `${c.plazas} ${c.plazas === 1 ? "plaza" : "plazas"} · ` : ""}${esc(c.sistema)} · ${c.fuente === "BOJA" ? "BOJA" : "BOE"} del ${E.fechaLarga(c.fecha, false)}${nueva(c) ? " · <b>nueva</b>" : ""}</p>
      <details><summary>Detalles</summary><p class="nota">${esc(c.detalle)}</p>${c.bases ? `<p class="nota"><b>Bases:</b> ${esc(c.bases)}</p>` : ""}${c.plazo ? `<p class="nota"><b>Plazo:</b> ${esc(c.plazo)} (fecha de fin aproximada: no cuenta festivos autonómicos ni locales).</p>` : ""}</details>
      <div class="enlaces"><a href="${esc(c.url)}" target="_blank" rel="noopener">Anuncio en el ${c.fuente === "BOJA" ? "BOJA" : "BOE"}</a>${c.pdf ? `<a href="${esc(c.pdf)}" target="_blank" rel="noopener">PDF</a>` : ""}</div></div>`;
  }).join("") || `<div class="vacio"><p>No hay convocatorias con este filtro.</p></div>`;
  const abiertas = conv.espana.filter(c => c.fin && c.fin >= hoy).length;
  return `<h1>Convocatorias</h1><p class="sub">Se revisan cada hora: BOE, BOJA, BOP de Sevilla, boletines autonómicos y provinciales de toda España, tablones de las sedes y páginas oficiales. Última revisión con cambios: ${E.fechaLarga(conv.actualizado.slice(0, 10), false)}.</p>
    ${(conv.fallos || []).length ? `<div class="aviso">⚠️ En la última revisión no se pudo leer: ${esc(conv.fallos.join(", "))}. Se vuelve a intentar en la siguiente y no se pierde nada de esos días.</div>` : ""}
    ${(() => { const n = novPorApartado(); return segmentos("segConv", seg, [["mias", "Las mías", n.mias], ["sevilla", "Sevilla", n.sevilla], ["espana", "España", n.espana]]); })()}
    ${seg === "mias" ? `<section class="bloque"><div class="bcab"><h2>Mis convocatorias</h2></div>${mias}</section>` : ""}
    ${seg === "sevilla" ? `<section class="bloque"><div class="bcab"><h2>Radar de Sevilla (BOP y Ayuntamiento)</h2><span>toda la provincia</span></div>
      <p class="nota">Todo lo de bomberos por turno libre que sale en el Boletín de la Provincia de Sevilla (bases, listas, tribunales, exámenes), revisado cada hora. Lo nuevo sale también en Hoy.</p>
      ${(conv.sevilla || []).length ? `<ul class="novedades radar">${conv.sevilla.slice(0, 25).map(x => `<li class="${nueva(x) ? "nueva" : ""}"><small>${E.fechaLarga(x.fecha, false)} · ${esc(x.org || "Sevilla")} · <b>${esc(x.tipo)}</b></small><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.titulo)}</a></li>`).join("")}</ul>`
        : `<div class="vacio"><p>Nada de bomberos en el BOP de Sevilla por ahora.</p></div>`}
      ${conv.sevilla_ok === false ? `<p class="nota">La primera revisión completa del BOP de Sevilla se hace en la próxima actualización de la mañana.</p>` : ""}
    </section>` : ""}
    ${seg === "espana" ? `<section class="bloque"><div class="bcab"><h2>Convocatorias España</h2><span>${abiertas} con plazo abierto</span></div>
      <p class="nota">Bombero/a por turno libre (oposición o concurso-oposición), sin promoción interna ni movilidad, del último año. Primero las de plazo de instancias abierto, después las que ya tienen bases y aún no plazo. Fuentes: BOE (toda España, cuando se abre el plazo) y BOJA (bases de Andalucía en cuanto se publican).</p>
      <div class="filtros">${[["todas", "Todas"], ["abiertas", "Plazo abierto"], ["bases", "Bases publicadas"], ["andalucia", "Andalucía"]].map(([k, t]) => `<button class="${f === k ? "on" : ""}" data-a="filtroConv" data-f="${k}">${t}</button>`).join("")}</div>
      ${espana}</section>` : ""}`;
}

/* ---------- Ajustes ---------- */
// Tema claro / oscuro / automático (solo este dispositivo: cada móvil puede tener el suyo).
function temaActual() { try { return localStorage.getItem("pp.tema") || "auto"; } catch (e) { return "auto"; } }
function ponerTema(t) {
  try { if (t === "auto") localStorage.removeItem("pp.tema"); else localStorage.setItem("pp.tema", t); } catch (e) {}
  const r = document.documentElement;
  if (t === "claro") r.dataset.theme = "light"; else if (t === "oscuro") r.dataset.theme = "dark"; else delete r.dataset.theme;
}

function vAjustes(hoy) {
  const comp = E.comparaRitmos(st, hoy);
  const ritmos = comp.map(r => `<label class="opcion ${st.ritmo === r.ritmo ? "on" : ""}"><input type="radio" name="ritmo" value="${r.ritmo}" ${st.ritmo === r.ritmo ? "checked" : ""}>
    <span><b>${r.nombre}</b> · ${r.txt}<br><small>1.ª vuelta: ${r.fechas[0] ? E.fechaLarga(r.fechas[0]) : "—"}${r.vueltasAntesExamen !== null ? ` · ${r.vueltasAntesExamen} vueltas antes del examen` : ""}</small></span></label>`).join("");
  return `<h1>Ajustes</h1>
    <div class="tarjeta"><h3>Apariencia</h3><div class="segm tres">${[["auto", "📱 Automático"], ["claro", "☀️ Claro"], ["oscuro", "🌙 Oscuro"]]
      .map(([v, t]) => `<button class="${temaActual() === v ? "on" : ""}" data-tema="${v}">${t}</button>`).join("")}</div>
      <p class="nota">Automático sigue el modo claro u oscuro de tu móvil. Se guarda en este dispositivo.</p></div>
    <div class="tarjeta"><h3>Ritmo</h3>${ritmos}</div>
    <div class="tarjeta"><h3>Fecha del examen</h3><input type="date" id="examen" value="${st.examen || ""}"><p class="nota">Con ella se calcula con cuántas vueltas llegas.</p></div>
    <div class="tarjeta"><h3>Enlace a Pokecallejero</h3><input type="url" id="calleUrl" placeholder="https://….netlify.app" value="${esc(st.callejeroUrl)}"><p class="nota">Aparece en el objetivo «Callejero» para abrirlo con un toque.</p></div>
    <div class="tarjeta"><h3>Semana actual</h3><button class="btn" data-a="editSemana" data-m="${E.lunes(hoy)}">Día libre y clases de Luis</button></div>
    <div class="tarjeta"><h3>Plan de referencia</h3><p class="nota">Sirve para ver si vas por delante o por detrás. ${st.base && st.base.v1 ? `Ahora: 1.ª vuelta el ${E.fechaLarga(st.base.v1)}.` : ""}</p><button class="btn" data-a="base">Fijar el plan de hoy como referencia</button></div>
    <div class="tarjeta"><h3>Cuenta</h3><p>${store.modo === "local" ? "Guardado solo en este dispositivo." : `Sincronizado con <b>${esc(store.email)}</b>.`}</p>
      ${store.modo === "local" ? "" : `<button class="btn sec" data-a="salir">Salir</button>`}</div>
    <p class="nota centro">Plan empezado el ${E.fechaLarga(st.inicio)}.</p>
    <p class="nota centro">Versión de la app: ${esc(window.PP_VERSION || "?")}</p>`;
}

/* ---------- modal de la semana ---------- */
function abrirSemana(mon) {
  const c = E.semana(st, mon);
  ui.modalSemana = {mon, libre: c.libre, luis: [...c.luis]};
  pintarModal();
}
function pintarModal() {
  const m = ui.modalSemana, box = $("#modal");
  if (!m) { box.hidden = true; return; }
  box.hidden = false;
  const fin = E.sumaDias(m.mon, 6);
  const err = m.luis.length ? `<p class="nota">${m.luis.length} ${m.luis.length === 1 ? "día" : "días"} de clase esta semana.</p>` : "";
  box.querySelector(".hoja").innerHTML = `<h2>Semana del ${E.fechaLarga(m.mon, false)} al ${E.fechaLarga(fin, false)}</h2>
    <h3>¿Qué día libras?</h3><div class="segm">${[5, 6].map(i => `<button class="${m.libre === i ? "on" : ""}" data-libre="${i}">${E.DIAS[i]}</button>`).join("")}</div>
    <h3>¿Qué días son las clases de Luis?</h3><p class="nota">Marca todos los que haya esta semana (los que sean). Esos días solo haces la clase y el callejero.</p>
    <div class="chips">${E.DIAS.map((n, i) => `<button class="${m.luis.includes(i) ? "on" : ""}" data-luis="${i}" ${i === m.libre ? "disabled" : ""}>${n}</button>`).join("")}</div>
    ${err}<div class="acciones"><button class="btn sec" data-m="cancelar">Ahora no</button><button class="btn" data-m="ok">Guardar semana</button></div>`;
  box.querySelectorAll("[data-libre]").forEach(b => b.onclick = () => { m.libre = +b.dataset.libre; m.luis = m.luis.filter(x => x !== m.libre); pintarModal(); });
  box.querySelectorAll("[data-luis]").forEach(b => b.onclick = () => {
    const i = +b.dataset.luis;
    m.luis = m.luis.includes(i) ? m.luis.filter(x => x !== i) : [...m.luis, i].sort();
    pintarModal();
  });
  box.querySelector("[data-m=cancelar]").onclick = () => { ui.modalSemana = null; ui.cerradoSemana = true; pintarModal(); };
  box.querySelector("[data-m=ok]").onclick = async () => {
    const parche = {semanas: {[m.mon]: {libre: m.libre, luis: m.luis}}};
    const primera = !Object.keys(st.semanas).length;
    ui.modalSemana = null;
    pintarModal();
    await guardar(parche);
    if (primera || !st.base || !st.base.v1) await guardar(E.fijarBase(st, HOY()));
  };
}

/* ---------- «Hasta aquí» ---------- */
// «📍 Me quedé aquí»: página, artículo o porcentaje de la parte, más una nota del apartado. Recoloca las vueltas.
function abrirHastaAqui(fecha, id, t) {
  const hoy = HOY();
  let it = fecha ? (E.dia(st, hoy, fecha).plan || []).find(x => x.id === id) : null;
  if (!it) it = (E.cola(st, "leg").porId.get(id) || E.cola(st, "esp").porId.get(id));
  if (!it) return;
  const r = E.rangos(it), previa = (st.marcas || {})[id] || {};
  let tipo = r.pags ? "pags" : r.arts ? "arts" : "pct", valor = previa.n || (r[tipo] ? r[tipo][0] : 50), nota = previa.txt || "";
  const box = $("#modal");
  box.hidden = false; box.dataset.cerrable = "1";
  const frac = () => tipo === "pct" ? valor / 100 : E.fraccionDe(r, tipo, valor);
  const pintarH = () => {
    const opciones = [r.pags && ["pags", "Página"], r.arts && ["arts", "Artículo"], ["pct", "Porcentaje"]].filter(Boolean);
    box.querySelector(".hoja").innerHTML = `<div class="hoja-cab"><h2>📍 ¿Dónde te has quedado?</h2><button class="ico cerrar" data-m="cancelar" aria-label="Cerrar">✕</button></div>
      <p><b>Tema ${it.n} · ${esc(it.titulo)}</b><br>${esc(it.nombre)}${it.ref ? `<br><small>📄 ${esc(it.ref)}</small>` : ""}</p>
      <div class="segm">${opciones.map(([k, n]) => `<button class="${tipo === k ? "on" : ""}" data-tipo="${k}">${n}</button>`).join("")}</div>
      <div class="hasta">${tipo === "pct" ? `<input type="range" id="valH" min="0" max="100" step="5" value="${valor}">`
        : `<label>${tipo === "pags" ? "Me he quedado en la página" : "Me he quedado en el artículo"} <input type="number" id="valH" inputmode="numeric" min="${r[tipo][0]}" max="${r[tipo][1]}" value="${valor}"></label>
           <small>De ${tipo === "pags" ? "la pág." : "el art."} ${r[tipo][0]} a ${r[tipo][1]}</small>`}
        <b id="fracH">≈ ${Math.round(frac() * 100)} % de esta parte hecho</b></div>
      <label class="campo"><span>Apartado o nota (opcional)</span><input type="text" id="notaH" maxlength="80" placeholder="Ej.: Cap. III, art. 41.2 · tabla de presiones" value="${esc(nota)}"></label>
      <p class="nota">Lo anterior cuenta como hecho y las vueltas se recolocan desde aquí.</p>
      <div class="acciones"><button class="btn sec" data-m="cancelar">Cancelar</button><button class="btn" data-m="ok">Guardar</button></div>`;
    box.querySelectorAll("[data-tipo]").forEach(b => b.onclick = () => { tipo = b.dataset.tipo; valor = tipo === "pct" ? 50 : r[tipo][0]; pintarH(); });
    const v = box.querySelector("#valH");
    v.oninput = () => { valor = +v.value || 0; box.querySelector("#fracH").textContent = `≈ ${Math.round(frac() * 100)} % de esta parte hecho`; };
    box.querySelector("#notaH").oninput = e => { nota = e.target.value; };
    box.querySelectorAll("[data-m=cancelar]").forEach(b => b.onclick = () => { box.hidden = true; });
    box.querySelector("[data-m=ok]").onclick = () => {
      box.hidden = true;
      const f = frac();
      const parche = fecha ? E.hastaAqui(st, hoy, fecha, id, f) : E.meQuede(st, hoy, t || it.t, id, f);
      const etiqueta = tipo === "pags" ? `pág. ${valor}` : tipo === "arts" ? `art. ${valor}` : `${valor} %`;
      parche.marcas = {[id]: {n: valor, tipo, txt: nota.trim(), et: etiqueta, fecha: hoy}};
      guardar(parche);
    };
  };
  pintarH();
}
const marcaHTML = id => { const m = (st.marcas || {})[id]; return m ? `<span class="quede">📍 Te quedaste en ${esc(m.et || "")}${m.txt ? ` · ${esc(m.txt)}` : ""}</span>` : ""; };

/* ---------- temporizador (crece lo que eliges mientras estudias) ---------- */
// El estado del temporizador vive en este dispositivo (localStorage) para que siga aunque se recargue la app.
const FK = "pp.foco";
let foco = null, focoTick = null, ocultoDesde = null;
const leerFoco = () => { try { return JSON.parse(localStorage.getItem(FK) || "null"); } catch (e) { return null; } };
const guardarFoco = () => { try { foco ? localStorage.setItem(FK, JSON.stringify(foco)) : localStorage.removeItem(FK); } catch (e) {} };
const ahora = () => Date.now();
const msEst = f => f.est + (f.estado === "run" ? ahora() - f.desde : 0);
const msDesc = f => f.desc + (f.estado === "pause" ? ahora() - f.desde : 0);
const mmss = ms => { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(x).padStart(2, "0"); };

const NOMBRE_FOCO = {callejero: "Callejero", clase: "Clase de Luis", estudio: "Estudio"};
const ICONO_FOCO = {callejero: "🗺️", clase: "🎓", estudio: "📚"};
function elegirYEmpezar(tipo, item, libre = false) {
  if (leerFoco()) { foco = leerFoco(); pintarFoco(); return; }
  const box = $("#modal");
  const disp = E.TIENDA.filter(x => E.tengo(st, x.id));
  let sel = (st.parque && st.parque.sel && E.tengo(st, st.parque.sel)) ? st.parque.sel : "extintor";
  const pintarE = () => {
    box.hidden = false;
    box.querySelector(".hoja").innerHTML = `${libre ? `<h2>⏱ Temporizador libre</h2><p class="nota">Úsalo cuando quieras. ¿Qué vas a hacer?</p>
      <div class="segm tres"><button class="${tipo === "estudio" ? "on" : ""}" data-tipo="estudio">📚 Estudio</button><button class="${tipo === "callejero" ? "on" : ""}" data-tipo="callejero">🗺️ Callejero</button><button class="${tipo === "clase" ? "on" : ""}" data-tipo="clase">🎓 Clase</button></div>
      <h3>¿Qué consigues para tu parque de bomberos?</h3>` : `<h2>⏱ ${NOMBRE_FOCO[tipo] || "Estudio"}: ¿qué consigues para tu parque de bomberos?</h2>`}
      <p class="nota">Mientras estudias se va fabricando o construyendo. Con al menos ${E.MIN_SESION} min sale adelante y va a tu parque. Si sales de la app más de 20 segundos con el temporizador en marcha, se pierde (el tiempo sí cuenta). Para descansar, usa «Parar».</p>
      <div class="chips objetos">${disp.map(x => `<button class="${x.id === sel ? "on" : ""}" data-o="${x.id}">${iconoPieza(x, "mini3d chico")}${esc(x.nombre)}</button>`).join("")}</div>
      <p class="nota">Desbloquea más en la tienda de «Mi parque».</p>
      <div class="acciones"><button class="btn sec" data-m="cancelar">Cancelar</button><button class="btn" data-m="ok">Empezar</button></div>`;
    box.querySelectorAll("[data-o]").forEach(b => b.onclick = () => { sel = b.dataset.o; pintarE(); });
    box.querySelectorAll("[data-tipo]").forEach(b => b.onclick = () => { tipo = b.dataset.tipo; pintarE(); });
    box.querySelector("[data-m=cancelar]").onclick = () => { box.hidden = true; };
    box.querySelector("[data-m=ok]").onclick = () => {
      box.hidden = true;
      const parte = item ? (E.dia(st, HOY(), HOY()).plan || []).find(x => x.id === item) : null;
      const que = parte ? `Tema ${parte.n} · ${parte.nombre}` : tipo === "clase" ? "Clase de Luis" : tipo === "callejero" ? (((st.calle && st.calle.sel) || []).join(" · ") || "Callejero") : libre ? "Temporizador libre" : "";
      foco = {tipo, obj: sel, item: item || null, que, libre, fecha: HOY(), ini: new Date().toISOString(), estado: "run", desde: ahora(), est: 0, desc: 0, seco: false};
      guardarFoco();
      if (!st.parque || st.parque.sel !== sel) guardar({parque: {sel}});
      pintarFoco();
    };
  };
  pintarE();
}

function pintarFoco() {
  const box = $("#foco");
  if (!foco) { box.hidden = true; document.body.classList.remove("enfoco"); clearInterval(focoTick); focoTick = null; mantenerPantalla(false); return; }
  box.hidden = false;
  document.body.classList.add("enfoco");
  mantenerPantalla(foco.estado === "run");
  const obj = E.TIENDA.find(x => x.id === foco.obj) || E.TIENDA[0];
  const est = msEst(foco), desc = msDesc(foco), min = est / 60000;
  const crece = Math.min(1, min / 25);  // a los 25 min está crecido del todo
  const listo = min >= E.MIN_SESION;
  box.innerHTML = `<div class="foco-in ${foco.estado}">
    <p class="foco-tipo">${ICONO_FOCO[foco.tipo] || "📚"} ${NOMBRE_FOCO[foco.tipo] || "Estudio"} · ${foco.estado === "run" ? "concentrado" : "en descanso"}</p>
    ${foco.que ? `<p class="foco-que">${esc(foco.que)}</p>` : ""}
    <div class="foco-arbol" style="--c:${crece}"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="54" class="pista"/><circle cx="60" cy="60" r="54" class="avance" style="stroke-dashoffset:${339.3 * (1 - Math.min(1, min / 25))}"/></svg>
      ${P3.disponible() ? `<span class="visor3d" id="visorFoco"></span>` : `<span class="obj ${foco.seco ? "seco" : ""}" style="transform:scale(${0.35 + 0.65 * crece})">${foco.seco ? (obj.tipo === "exterior" ? "🥀" : "💥") : listo ? obj.icono : obj.tipo === "exterior" ? "🌱" : "🏗️"}</span>`}</div>
    <p class="foco-obj">${foco.seco ? (obj.tipo === "exterior" ? "Se ha secado" : "Se ha estropeado") + " por salir de la app. El tiempo sigue contando." : listo ? `${esc(obj.nombre)} ya está a salvo: sigue para terminarlo del todo` : `${obj.tipo === "exterior" ? "Plantando" : obj.tipo === "material" ? "Fabricando" : "Construyendo"}: ${esc(obj.nombre)} (a salvo a los ${E.MIN_SESION} min)`}</p>
    ${foco.pregunta ? `<div class="foco-pregunta"><b>La app ha estado oculta ${foco.pregunta >= 120 ? Math.round(foco.pregunta / 60) + " min" : foco.pregunta + " s"}. ¿Qué ha pasado?</b>
      <div class="foco-btns"><button class="btn grande2" data-f="bloqueo">🔒 Se bloqueó la pantalla</button><button class="btn sec grande2" data-f="sali">📱 He salido de la app</button></div></div>` : ""}
    <div class="foco-tiempos"><div><b>${mmss(est)}</b><span>estudio</span></div><div><b>${mmss(desc)}</b><span>descanso</span></div></div>
    <div class="foco-btns">${foco.estado === "run"
      ? `<button class="btn sec grande2" data-f="parar">⏸ Parar</button>`
      : `<button class="btn grande2" data-f="seguir">▶ Seguir</button>`}
      <button class="btn grande2 fin" data-f="fin">⏹ Finalizar</button></div>
    <p class="nota claro">No puedes salir de aquí hasta parar o finalizar.</p></div>`;
  box.querySelectorAll("[data-f]").forEach(b => b.onclick = () => accionFoco(b.dataset.f));
  const vh = box.querySelector("#visorFoco");
  if (vh) { try { P3.visorCreciendo(vh, obj.id, listo ? Math.max(crece, 0.5) : crece, foco.seco); } catch (e) {} }
  if (!focoTick) focoTick = setInterval(() => { if (foco) pintarFoco(); }, 1000);
}

async function accionFoco(a) {
  if (!foco) return;
  const t = ahora();
  if (a === "bloqueo") { delete foco.pregunta; }
  else if (a === "sali") { delete foco.pregunta; foco.seco = true; }
  else if (a === "parar" && foco.estado === "run") { foco.est += t - foco.desde; foco.estado = "pause"; foco.desde = t; }
  else if (a === "seguir" && foco.estado === "pause") { foco.desc += t - foco.desde; foco.estado = "run"; foco.desde = t; }
  else if (a === "fin") {
    if (foco.estado === "run") foco.est += t - foco.desde; else foco.desc += t - foco.desde;
    const f = foco; foco = null; guardarFoco(); pintarFoco();
    const est = Math.round(f.est / 60000), desc = Math.round(f.desc / 60000);
    const ok = !f.seco && est >= E.MIN_SESION;
    const rec = st.dias[f.fecha] || {};
    const id = "s" + Date.parse(f.ini).toString(36);
    await guardar({dias: {[f.fecha]: {sesiones: {[id]: {tipo: f.tipo, ini: f.ini, est, desc, obj: f.obj, ok, item: f.item || null, libre: !!f.libre}}}}});
    finFoco(f, est, desc, ok, id);
    return;
  }
  guardarFoco(); pintarFoco();
}

function finFoco(f, est, desc, ok, sid) {
  const box = $("#modal"), obj = E.TIENDA.find(x => x.id === f.obj) || E.TIENDA[0];
  const hoy = HOY(), d = E.dia(st, hoy, f.fecha), rec = st.dias[f.fecha] || {};
  const i = f.tipo === "callejero" ? 4 : E.I_ESTUDIO;
  const yaHecho = rec.c && rec.c[i];
  const md = E.minutosDia(st.dias[f.fecha]), totalHoy = f.tipo === "callejero" ? md.cal : f.tipo === "clase" ? md.clase : md.est;
  box.hidden = false;
  box.querySelector(".hoja").innerHTML = `<div class="fin-foco"><div class="big">${ok ? iconoPieza(obj, "mini3d grande") : obj.tipo === "exterior" ? "🥀" : "💥"}</div>
    <h2>${ok ? `¡${esc(obj.nombre)} ya está en tu parque!` : f.seco ? "Se perdió por salir de la app" : `Menos de ${E.MIN_SESION} min: no ha salido adelante`}</h2>
    <p>${f.tipo === "clase" ? "Clase" : f.tipo === "callejero" ? "Callejero" : "Estudio"}: <b>${E.textoMin(est)}</b> · Descanso: <b>${E.textoMin(desc)}</b> · +${est} monedas</p>
    <p class="nota">Hoy llevas ${E.textoMin(totalHoy)} de ${f.tipo === "callejero" ? "callejero" : f.tipo === "clase" ? "clase de Luis" : "estudio"}.</p></div>
    <div class="acciones">${f.libre && f.tipo === "estudio" && est > 0 ? `<button class="btn sec" data-m="no">Ahora no</button><button class="btn" data-m="estudiado">📝 Apuntar qué he estudiado</button>`
      : !yaHecho && d.tipo !== "libre" ? `<button class="btn sec" data-m="no">Aún no he acabado</button><button class="btn" data-m="marcar">Marcar ${f.tipo === "callejero" ? "el callejero" : f.tipo === "clase" ? "la clase" : "el estudio"} como hecho</button>` : `<button class="btn" data-m="no">Vale</button>`}</div>`;
  box.querySelector("[data-m=no]").onclick = () => { box.hidden = true; };
  const eb = box.querySelector("[data-m=estudiado]");
  if (eb) eb.onclick = () => abrirEstudiado(f.fecha, sid, est);
  const mb = box.querySelector("[data-m=marcar]");
  if (mb) mb.onclick = async () => {
    box.hidden = true;
    const parche = E.marcar(st, hoy, f.fecha, i, true);
    if (i === 4) parche.dias[f.fecha].cal = (st.calle && st.calle.sel) || [];
    if (i === E.I_ESTUDIO && parche.dias[f.fecha].s) parche.dias[f.fecha].s.real = totalHoy;
    await guardar(parche);
  };
}

// Después del temporizador libre: qué has estudiado exactamente (tema, partes terminadas y dónde te quedaste).
// Solo se apunta eso: no da por hecho nada más del temario. El tiempo ya cuenta como estudio.
function abrirEstudiado(fecha, sid, min) {
  const box = $("#modal"), hoy = HOY();
  const primeroPendiente = t => { const h = E.hecho(st, hoy), c = E.cola(st, t).items.find(x => (h[x.id] || 0) < 1 - 1e-6); return c ? c.n : (E.temas(st, t)[0] || {}).n; };
  const plan = E.dia(st, hoy, fecha);
  let t = plan.materia === "esp" ? "esp" : "leg", n = primeroPendiente(t), hechas = new Set(), medias = "", tipo = "pct", valor = 50, nota = "";
  box.hidden = false; box.dataset.cerrable = "1";
  const pintarS = () => {
    const temasT = E.temas(st, t), {v, partes} = E.partesTema(st, hoy, t, n);
    const pm = partes.find(p => p.id === medias), r = pm ? E.rangos(pm) : {};
    if (pm && tipo !== "pct" && !r[tipo]) tipo = "pct";
    const opciones = pm ? [r.pags && ["pags", "Página"], r.arts && ["arts", "Artículo"], ["pct", "Porcentaje"]].filter(Boolean) : [];
    box.querySelector(".hoja").innerHTML = `<div class="hoja-cab"><h2>📝 ¿Qué has estudiado?</h2><button class="ico cerrar" data-m="cerrar" aria-label="Cerrar">✕</button></div>
      <p class="nota">${E.textoMin(min)} de estudio ya sumados a hoy. Dime qué has hecho exactamente y lo apunto en tu temario.</p>
      <div class="segm"><button class="${t === "leg" ? "on" : ""}" data-mat="leg">Legislación</button><button class="${t === "esp" ? "on" : ""}" data-mat="esp">Específico</button></div>
      <label class="campo"><span>Tema</span><select id="temaE">${temasT.map(x => `<option value="${x.n}" ${x.n === n ? "selected" : ""}>Tema ${x.n} · ${esc(x.titulo)}</option>`).join("")}</select></label>
      <div class="campo"><span>Partes que has terminado${v > 1 ? ` (${v}.ª vuelta)` : ""}</span>
        <ul class="partes-e">${partes.map(p => {
          const ya = p.hecho >= 1 - 1e-6, on = ya || hechas.has(p.id);
          return `<li class="${on ? "on" : ""} ${ya ? "ya" : ""}"><label><input type="checkbox" data-p="${p.id}" ${on ? "checked" : ""} ${ya ? "disabled" : ""}>
            <span>${p.partes > 1 ? `Parte ${p.parte}/${p.partes}: ` : ""}${esc(p.nombre)}${p.ref ? `<small>📄 ${esc(p.ref)}</small>` : ""}
            <small>${ya ? "✓ ya estaba hecha" : p.hecho > 0 ? `llevabas un ${Math.round(p.hecho * 100)} %` : E.textoMin(p.min)}</small></span></label></li>`; }).join("")}</ul></div>
      <label class="campo"><span>¿Te quedaste a medias en alguna?</span><select id="mediasE"><option value="">No, en ninguna</option>${partes.filter(p => p.hecho < 1 - 1e-6 && !hechas.has(p.id))
        .map(p => `<option value="${p.id}" ${p.id === medias ? "selected" : ""}>${p.partes > 1 ? `Parte ${p.parte}/${p.partes}: ` : ""}${esc(p.nombre)}</option>`).join("")}</select></label>
      ${pm ? `<div class="segm ${opciones.length === 3 ? "tres" : ""}">${opciones.map(([k, x]) => `<button class="${tipo === k ? "on" : ""}" data-tipo="${k}">${x}</button>`).join("")}</div>
        <div class="hasta">${tipo === "pct" ? `<input type="range" id="valE" min="0" max="100" step="5" value="${valor}">`
          : `<label>${tipo === "pags" ? "Me he quedado en la página" : "Me he quedado en el artículo"} <input type="number" id="valE" inputmode="numeric" min="${r[tipo][0]}" max="${r[tipo][1]}" value="${valor}"></label><small>De ${tipo === "pags" ? "la pág." : "el art."} ${r[tipo][0]} a ${r[tipo][1]}</small>`}
          <b id="fracE">≈ ${Math.round(frac() * 100)} % de esa parte</b></div>` : ""}
      <label class="campo"><span>Nota (opcional)</span><input type="text" id="notaE" maxlength="100" placeholder="Ej.: repaso de los arts. 14 a 29 con esquema" value="${esc(nota)}"></label>
      <div class="acciones"><button class="btn sec" data-m="cerrar">Solo el tiempo</button><button class="btn" data-m="ok">Guardar</button></div>`;
    function frac() { if (!pm) return 0; return tipo === "pct" ? valor / 100 : E.fraccionDe(r, tipo, valor); }
    box.querySelectorAll("[data-mat]").forEach(b => b.onclick = () => { t = b.dataset.mat; n = primeroPendiente(t); hechas = new Set(); medias = ""; pintarS(); });
    box.querySelector("#temaE").onchange = e => { n = +e.target.value; hechas = new Set(); medias = ""; pintarS(); };
    box.querySelectorAll("[data-p]").forEach(c => c.onchange = () => { c.checked ? hechas.add(c.dataset.p) : hechas.delete(c.dataset.p); if (hechas.has(medias)) medias = ""; pintarS(); });
    box.querySelector("#mediasE").onchange = e => { medias = e.target.value; const p = partes.find(x => x.id === medias), rr = p ? E.rangos(p) : {}; tipo = rr.pags ? "pags" : rr.arts ? "arts" : "pct"; valor = tipo === "pct" ? 50 : rr[tipo][0]; pintarS(); };
    box.querySelectorAll("[data-tipo]").forEach(b => b.onclick = () => { tipo = b.dataset.tipo; valor = tipo === "pct" ? 50 : r[tipo][0]; pintarS(); });
    const vE = box.querySelector("#valE");
    if (vE) vE.oninput = () => { valor = +vE.value || 0; box.querySelector("#fracE").textContent = `≈ ${Math.round(frac() * 100)} % de esa parte`; };
    box.querySelector("#notaE").oninput = e => { nota = e.target.value; };
    box.querySelectorAll("[data-m=cerrar]").forEach(b => b.onclick = () => { box.hidden = true; });
    box.querySelector("[data-m=ok]").onclick = () => {
      const ids = [...hechas], m = pm ? {id: pm.id, frac: frac()} : null;
      if (!ids.length && !m) { if (!confirm("No has marcado ninguna parte. ¿Guardar solo el tiempo?")) return; box.hidden = true; return; }
      box.hidden = true;
      const parche = E.estudiado(st, hoy, ids, m);
      const etiqueta = pm ? (tipo === "pags" ? `pág. ${valor}` : tipo === "arts" ? `art. ${valor}` : `${valor} %`) : "";
      if (pm) parche.marcas = {[pm.id]: {n: valor, tipo, txt: nota.trim(), et: etiqueta, fecha: hoy}};
      parche.dias = {[fecha]: {sesiones: {[sid]: {estudiado: {t, n, ids, medias: m ? {...m, et: etiqueta} : null, txt: nota.trim()}}}}};
      guardar(parche);
    };
  };
  pintarS();
}

// Si sales de la app con el temporizador en marcha más de 20 s, lo que crece se seca (el tiempo sigue contando).
// Pantalla siempre encendida mientras cuenta (Screen Wake Lock, si el móvil lo permite).
let bloqueoPantalla = null, pidiendoPantalla = false;
async function mantenerPantalla(on) {
  try {
    if (on && "wakeLock" in navigator && !bloqueoPantalla && !pidiendoPantalla && !document.hidden) {
      pidiendoPantalla = true;
      bloqueoPantalla = await navigator.wakeLock.request("screen").finally(() => { pidiendoPantalla = false; });
      bloqueoPantalla.addEventListener("release", () => { bloqueoPantalla = null; });
    } else if (!on && bloqueoPantalla) { await bloqueoPantalla.release(); bloqueoPantalla = null; }
  } catch (e) { bloqueoPantalla = null; }
}
// Si la app se oculta más de 20 s con el temporizador en marcha, al volver se pregunta qué ha pasado: si solo se
// bloqueó la pantalla, sigue creciendo; si saliste de la app, se pierde (el tiempo cuenta igual).
document.addEventListener("visibilitychange", () => {
  if (!foco || foco.estado !== "run") { ocultoDesde = null; return; }
  if (document.hidden) { ocultoDesde = ahora(); return; }
  mantenerPantalla(true);
  if (ocultoDesde && ahora() - ocultoDesde > 20000 && !foco.seco) { foco.pregunta = Math.round((ahora() - ocultoDesde) / 1000); guardarFoco(); pintarFoco(); }
  ocultoDesde = null;
});
window.addEventListener("beforeunload", e => { if (foco && foco.estado === "run") { e.preventDefault(); e.returnValue = ""; } });

/* ---------- Mi parque ---------- */
function iconoPieza(x, cls = "mini3d") {
  if (P3.disponible()) { try { return `<img class="${cls}" src="${P3.miniatura(x.id)}" alt="${esc(x.nombre)}">`; } catch (e) {} }
  return `<span class="${cls} emo">${x.icono}</span>`;
}
function datosCiudad(hoy) {
  const e = E.estadisticas(st, hoy), piezas = E.piezasCiudad(st, hoy);
  const abiertas = E.CIUDAD.filter(z => E.zonaAbierta(z.id, e.total)).map(z => z.id);
  const cuenta = {};
  for (const p of piezas) cuenta[p.id] = (cuenta[p.id] || 0) + 1;
  return {e, piezas, abiertas, cuenta};
}
function montarParque() {
  const host = $("#parque3dHost");
  if (!host || !P3.disponible()) return;
  const hoy = HOY(), {piezas, abiertas} = datosCiudad(hoy);
  let visto = [];
  try { visto = JSON.parse(localStorage.getItem("pp.parqueVisto") || "[]"); } catch (e) {}
  const keys = piezas.map(p => p.key), nuevos = keys.filter(k => !visto.includes(k));
  try { localStorage.setItem("pp.parqueVisto", JSON.stringify(keys)); } catch (e) {}
  const zonaDe = {}, horas = {};
  for (const x of E.TIENDA) zonaDe[x.id] = x.zona;
  for (const z of E.CIUDAD) horas[z.id] = z.horas;
  try {
    host.appendChild(P3.parque({piezas, zonaDe, pos: (st.parque && st.parque.pos) || {}, abiertas, horas, nuevos,
      onMover: (key, v) => guardar({parque: {pos: {[key]: v.map(n => Math.round(n * 100) / 100)}}})}));
    P3.editar(!!ui.editarParque);
    host.classList.add("con3d");
  } catch (e) { console.warn("parque 3D", e); host.classList.remove("con3d"); host.insertAdjacentHTML("beforeend", `<p class="nota">No se pudo dibujar el 3D (${esc(e.message || e)}).</p>`); }
}

function vParque(hoy) {
  const {e, piezas, abiertas, cuenta} = datosCiudad(hoy);
  const h = m => m >= 60 ? `${Math.floor(m / 60)} h ${Math.round(m % 60)} min` : `${Math.round(m)} min`;
  const perdidos = e.plantados.filter(x => !x.ok).length;
  const sig = E.CIUDAD.find(z => !abiertas.includes(z.id));
  const lista = E.TIENDA.filter(x => cuenta[x.id]).sort((a, b) => cuenta[b.id] - cuenta[a.id]);
  // Plano sencillo (si el 3D no carga): el parque siempre visible, con un hueco por pieza que se va llenando.
  const fallback = `<div class="escena plano">${[...E.ZONAS.map(z => ({t: `${z.icono} ${z.nombre}`, cls: z.tipo, xs: E.TIENDA.filter(x => x.zona === "parque" && x.tipo === z.tipo)})),
    ...E.CIUDAD.filter(z => z.id !== "parque").map(z => ({t: `${z.icono} ${z.nombre}${abiertas.includes(z.id) ? "" : ` · 🔒 ${z.horas} h`}`, cls: "ciudad" + (abiertas.includes(z.id) ? "" : " cerrada"), xs: E.TIENDA.filter(x => x.zona === z.id)}))]
    .map(g => `<div class="zona z-${g.cls}"><span class="rotulo">${g.t}</span><div class="huecos">${g.xs.map(x => cuenta[x.id]
      ? `<span class="pieza" title="${esc(x.nombre)}">${iconoPieza(x, "mini3d")}${cuenta[x.id] > 1 ? `<i>×${cuenta[x.id]}</i>` : ""}</span>`
      : `<span class="hueco" title="${esc(x.nombre)}"></span>`).join("")}</div></div>`).join("")}</div>
    ${P3.error ? `<p class="nota">No se ha podido cargar el parque en 3D en este dispositivo (${esc(P3.error)}). <button class="enlace" data-a="reintentar3d">Reintentar</button></p>` : ""}`;
  return `<div class="parque-cab"><h1>Mi parque</h1><div class="parque-btns">
      ${P3.disponible() ? `<button class="btn sec ${ui.editarParque ? "on" : ""}" data-a="editarParque">${ui.editarParque ? "✓ Listo" : "✋ Mover"}</button>` : ""}
      <button class="btn tienda-btn" data-a="tienda">🛒 Tienda · 🪙 ${e.monedas}</button></div></div>
    ${ui.editarParque ? `<div class="aviso">✋ Arrastra cualquier pieza para cambiarla de sitio. Toca dos veces para girarla. Cuando acabes, pulsa «Listo».</div>` : ""}
    <div id="parque3dHost" class="parque3d-host">${fallback}</div>
    ${P3.disponible() ? `<p class="nota centro">Toca un sitio para acercarte · arrastra para girar · pellizca o usa la rueda para el zoom.</p>` : ""}
    ${P3.disponible() ? (() => {
      const nb = P3.nBomberos(piezas.length), acc = P3.accionesDe(piezas.map(x => x.id)), todas = Object.keys(P3.ACCIONES_TEXTO).length;
      const faltan = (nb - 1) * 4 + 1 - piezas.length;
      return `<div class="tarjeta guardia"><h3>👨‍🚒 ${nb} ${nb === 1 ? "bombero" : "bomberos"} de guardia${nb < 8 ? ` <small>· el siguiente llega con ${faltan} ${faltan === 1 ? "pieza" : "piezas"} más</small>` : ""}</h3>
        <p class="nota">${acc.length ? `Ya saben ${acc.map(a => P3.ACCIONES_TEXTO[a]).join(", ")}.` : "De momento pasean por el parque: consigue piezas y empezarán a usarlas."}
        ${acc.length < todas ? ` Les quedan ${todas - acc.length} cosas por aprender: cada tipo de pieza nueva les enseña algo.` : " ¡Lo hacen todo!"}</p></div>`;
    })() : ""}
    <div class="parque-stats"><div class="grande"><b>${h(e.hoy)}</b><span>hoy</span></div><div><b>${h(e.semana)}</b><span>esta semana</span></div>
      <div><b>${h(e.mes)}</b><span>este mes</span></div><div><b>${h(e.anio)}</b><span>este año</span></div><div><b>${h(e.total)}</b><span>en total</span></div>
      <div class="monedas"><b>🪙 ${e.monedas}</b><span>monedas</span></div></div>
    ${(() => { const r = E.repartoMinutos(st, hoy), cel = (ic, nom, k, cls) => `<div class="${cls}"><span class="rp-ic">${ic}</span><b>${h(r.total[k])}</b><span>${nom}</span><small>esta semana ${h(r.semana[k])}</small></div>`;
      return `<div class="reparto cuatro">${cel("📜", "Legislación", "leg", "rp-leg")}${cel("🔥", "Específico", "esp", "rp-esp")}${cel("🗺️", "Callejero", "cal", "rp-cal")}${cel("🎓", "Clase de Luis", "clase", "rp-clase")}</div>
        ${r.total.otro ? `<p class="nota">Y ${h(r.total.otro)} de estudio sin materia (con el temporizador libre sin apuntar qué estudiaste).</p>` : ""}`; })()}
    <div class="tarjeta"><h3>Tu ciudad de bomberos</h3><ul class="ciudad">${E.CIUDAD.map(z => {
      const ab = abiertas.includes(z.id), falta = Math.max(0, z.horas * 60 - e.total);
      const n = piezas.filter(p => (E.TIENDA.find(t => t.id === p.id) || {}).zona === z.id).length;
      return `<li class="${ab ? "ok" : ""}"><b>${z.icono} ${z.nombre}</b><span>${ab ? `${n} ${n === 1 ? "pieza" : "piezas"}` : `🔒 se abre a las ${z.horas} h · te faltan ${h(falta)}`}</span></li>`;
    }).join("")}</ul>${sig ? `<p class="nota">Cuantas más horas estudies, más grande se hace tu ciudad. La próxima zona, ${sig.nombre}, se abre a las ${sig.horas} h.</p>` : `<p class="nota">¡Has abierto toda la ciudad!</p>`}</div>
    <div class="tarjeta"><h3>Tus piezas (${piezas.length})</h3>
      ${lista.length ? `<ul class="mis-piezas">${lista.map(x => `<li>${iconoPieza(x, "mini3d")}<span>${esc(x.nombre)}</span><b>×${cuenta[x.id]}</b></li>`).join("")}</ul>`
        : `<p class="nota">Aún no tienes piezas. Usa el temporizador junto a lo que estudias en «Hoy» y elige qué quieres crear: con al menos ${E.MIN_SESION} min aparece en tu parque. Cada repetición es otra copia en el mapa.</p>`}
      ${perdidos ? `<p class="nota">💥 ${perdidos} ${perdidos === 1 ? "se perdió" : "se perdieron"} por salir de la app o por no llegar a ${E.MIN_SESION} min.</p>` : ""}</div>
    <p class="nota">Estudio ${h(e.est)} · Callejero ${h(e.cal)} · Descanso ${h(e.desc)} · ${e.sesiones} sesiones con temporizador. 1 minuto estudiado = 1 moneda.</p>
    <div class="botones-tiempo"><button class="btn temp" data-a="focoLibre">⏱ Temporizador libre</button><button class="btn sec" data-a="olvidado">➕ Apuntar tiempo olvidado</button></div>
    <p class="nota">El temporizador libre lo puedes usar cuando quieras, aunque no toque: el tiempo se suma a tu estudio o a tu callejero y al terminar apuntas qué has estudiado.</p>`;
}

// Apuntar a mano una sesión que no se registró (o que se perdió): cuenta como tiempo, monedas y pieza.
// Cambiar, quitar o añadir un objetivo diario. Lo que se quita deja de contar desde hoy; los días pasados no cambian.
const ICONOS_OBJ = ["✅", "⏰", "🛏️", "💊", "🏃", "🏋️", "🚴", "🏊", "🧘", "🥗", "💧", "🍎", "🚫", "🍺", "📵", "😴", "📖", "📚", "🧠", "📝", "🚒", "🧹", "🙏", "💰"];
function abrirObjetivo(i) {
  const box = $("#modal"), hoy = HOY(), o = i === null ? {t: "", ic: "✅"} : E.listaObjetivos(st)[i];
  let ic = o.ic;
  box.hidden = false; box.dataset.cerrable = "1";
  box.querySelector(".hoja").innerHTML = `<div class="hoja-cab"><h2>${i === null ? "➕ Nuevo objetivo" : "✎ Objetivo"}</h2><button class="ico cerrar" data-m="cerrar" aria-label="Cerrar">✕</button></div>
    <label class="campo"><span>Qué tienes que hacer</span><input type="text" id="objT" maxlength="80" value="${esc(o.t)}" placeholder="Por ejemplo: leer 10 páginas"></label>
    <div class="campo"><span>Icono</span><div class="iconos-obj">${ICONOS_OBJ.map(x => `<button class="${x === ic ? "on" : ""}" data-ic="${x}">${x}</button>`).join("")}</div></div>
    <p class="nota">${i === null ? "Cuenta desde hoy para los puntos. Los días anteriores no cambian." : "Si lo quitas, deja de contar desde hoy. Los días pasados se quedan como estaban."}</p>
    <div class="acciones">${i === null ? `<button class="btn sec" data-m="cerrar">Cancelar</button>` : `<button class="btn sec peligro" data-m="quitar">🗑 Eliminar</button>`}<button class="btn" data-m="ok">Guardar</button></div>`;
  const inp = box.querySelector("#objT");
  setTimeout(() => inp.focus(), 50);
  box.querySelectorAll("[data-ic]").forEach(b => b.onclick = () => { ic = b.dataset.ic; box.querySelectorAll("[data-ic]").forEach(x => x.classList.toggle("on", x === b)); });
  box.querySelectorAll("[data-m=cerrar]").forEach(b => b.onclick = () => { box.hidden = true; });
  const q = box.querySelector("[data-m=quitar]");
  if (q) q.onclick = () => {
    if (!confirm(`¿Eliminar «${o.t}»? Deja de contar desde hoy.`)) return;
    box.hidden = true; guardar(E.quitarObjetivo(st, i, hoy));
  };
  box.querySelector("[data-m=ok]").onclick = () => {
    const t = inp.value.trim();
    if (!t) { inp.focus(); return; }
    box.hidden = true;
    guardar(i === null ? E.anadirObjetivo(st, t, ic, hoy) : E.editarObjetivo(st, i, t, ic));
  };
}

function abrirOlvidado() {
  const box = $("#modal"), hoy = HOY();
  box.hidden = false; box.dataset.cerrable = "1";
  const disp = E.TIENDA.filter(x => E.tengo(st, x.id));
  box.querySelector(".hoja").innerHTML = `<div class="hoja-cab"><h2>➕ Apuntar tiempo olvidado</h2><button class="ico cerrar" data-m="cerrar" aria-label="Cerrar">✕</button></div>
    <p class="nota">Para una sesión que hiciste y no quedó registrada. Cuenta como tiempo de estudio, monedas y pieza para tu parque.</p>
    <label class="campo"><span>Día</span><input type="date" id="olvF" value="${hoy}" max="${hoy}"></label>
    <div class="segm"><button class="on" data-tipo="callejero">🗺️ Callejero</button><button data-tipo="estudio">📚 Estudio</button></div>
    <label class="campo"><span>Minutos</span><input type="number" id="olvM" inputmode="numeric" min="1" max="600" value="30"></label>
    <label class="campo"><span>Pieza conseguida</span><select id="olvO">${disp.map(x => `<option value="${x.id}">${esc(x.nombre)}</option>`).join("")}</select></label>
    <div class="acciones"><button class="btn sec" data-m="cerrar">Cancelar</button><button class="btn" data-m="ok">Guardar</button></div>`;
  let tipo = "callejero";
  box.querySelectorAll("[data-tipo]").forEach(b => b.onclick = () => { tipo = b.dataset.tipo; box.querySelectorAll("[data-tipo]").forEach(x => x.classList.toggle("on", x === b)); });
  box.querySelectorAll("[data-m=cerrar]").forEach(b => b.onclick = () => { box.hidden = true; });
  box.querySelector("[data-m=ok]").onclick = () => {
    const f = box.querySelector("#olvF").value || hoy, m = Math.max(1, Math.round(+box.querySelector("#olvM").value || 0)), obj = box.querySelector("#olvO").value;
    box.hidden = true;
    const ini = new Date().toISOString(), id = "m" + Date.now().toString(36);
    guardar({dias: {[f]: {sesiones: {[id]: {tipo, ini, est: m, desc: 0, obj, ok: m >= E.MIN_SESION, manual: true}}}}});
  };
}

function abrirTienda() {
  const box = $("#modal"), hoy = HOY();
  const pintarT = () => {
    const {e, abiertas, cuenta} = datosCiudad(hoy), sel = st.parque && st.parque.sel;
    const item = x => {
      const tiene = E.tengo(st, x.id), abierta = abiertas.includes(x.zona), puede = abierta && e.monedas >= x.precio;
      const zona = E.CIUDAD.find(z => z.id === x.zona);
      return `<li class="${tiene ? "tiene" : puede ? "puede" : ""} ${abierta ? "" : "cerrada"}">${iconoPieza(x, "ti")}<div><b>${esc(x.nombre)}</b>${cuenta[x.id] ? ` <span class="chip visto">×${cuenta[x.id]}</span>` : ""}
        <small>${!abierta ? `🔒 se abre con ${zona.horas} h estudiadas` : x.precio ? `🪙 ${x.precio}` : "Gratis"}${abierta && !tiene && !puede ? ` · te faltan ${x.precio - e.monedas}` : tiene ? " · desbloqueado" : ""}${x.repetible ? " · repetible" : ""}</small></div>
        ${tiene ? (sel === x.id ? `<span class="chip visto">elegido</span>` : `<button class="enlace peque" data-u="${x.id}">Usar</button>`)
          : `<button class="btn peque" data-c="${x.id}" ${puede ? "" : "disabled"}>Comprar</button>`}</li>`;
    };
    const grupos = [
      ...E.ZONAS.map(z => ({t: `${z.icono} ${z.nombre}`, xs: E.TIENDA.filter(x => x.zona === "parque" && x.tipo === z.tipo)})),
      ...E.CIUDAD.filter(z => z.id !== "parque").map(z => ({t: `${z.icono} ${z.nombre}${abiertas.includes(z.id) ? "" : ` · 🔒 ${z.horas} h`}`, xs: E.TIENDA.filter(x => x.zona === z.id)})),
    ];
    box.hidden = false;
    box.dataset.cerrable = "1";
    box.querySelector(".hoja").innerHTML = `<div class="hoja-cab sticky"><h2>🛒 Tienda</h2><b>🪙 ${e.monedas}</b><button class="ico cerrar" data-m="cerrar" aria-label="Cerrar">✕</button></div>
      <p class="nota">1 minuto estudiado = 1 moneda. Lo que compras queda desbloqueado para crearlo con el temporizador tantas veces como quieras: cada vez es otra copia en tu parque. Las zonas nuevas de la ciudad se abren con las horas estudiadas.</p>
      ${grupos.map(g => `<h4 class="zona-t">${g.t}</h4><ul class="tienda">${g.xs.map(item).join("")}</ul>`).join("")}
      <div class="acciones"><button class="btn" data-m="cerrar">Cerrar</button></div>`;
    box.querySelectorAll("[data-c]").forEach(b => b.onclick = async () => {
      const it = E.TIENDA.find(x => x.id === b.dataset.c);
      if (it && confirm(`¿Comprar ${it.nombre} por ${it.precio} monedas?`)) { await guardar({parque: {compras: {[it.id]: hoy}}}); pintarT(); }
    });
    box.querySelectorAll("[data-u]").forEach(b => b.onclick = async () => { await guardar({parque: {sel: b.dataset.u}}); pintarT(); });
    box.querySelectorAll("[data-m=cerrar]").forEach(b => b.onclick = () => { box.hidden = true; });
  };
  pintarT();
}

/* ---------- niveles y recompensas ---------- */
function abrirNiveles() {
  const box = $("#modal"), hoy = HOY(), total = E.resumen(st, hoy).total, actual = E.rango(total);
  const pintarN = () => {
    box.hidden = false;
    box.dataset.cerrable = "1";
    box.querySelector(".hoja").innerHTML = `<div class="hoja-cab sticky"><h2>Niveles y recompensas</h2><button class="ico cerrar" data-m="cerrar" aria-label="Cerrar">✕</button></div>
      <p class="nota">Tienes <b>${total} puntos</b>. Cada nivel trae su recompensa: tú te encargas de cumplirla y aquí la marcas.</p>
      <ul class="niveles">${E.RANGOS.map(r => {
        const min = r.min === -Infinity ? 0 : r.min, ok = total >= min, es = r.nombre === actual.nombre;
        const hecho = (st.premios || {})[r.nombre];
        const falta = min - total;
        return `<li class="${ok ? "ok" : ""} ${es ? "actual" : ""}"><span class="ni">${r.icono}</span>
          <div><b>${esc(r.nombre)}</b> <small>${r.min === -Infinity ? "inicio" : `${min} puntos`}${es ? " · tu nivel" : ""}</small>
          ${r.premio ? `<p>🎁 ${esc(r.premio)}</p>` : `<p class="nota">El punto de partida.</p>`}
          ${r.premio ? (ok ? (hecho ? `<span class="cumplida">✓ Cumplida el ${E.fechaLarga(hecho, false)}</span> <button class="enlace peque" data-p="${esc(r.nombre)}" data-v="0">Desmarcar</button>`
            : `<button class="btn peque" data-p="${esc(r.nombre)}" data-v="1">Marcar como cumplida</button>`) : `<span class="nota">Te faltan ${falta} ${falta === 1 ? "punto" : "puntos"}</span>`) : ""}</div></li>`;
      }).join("")}</ul>
      <div class="acciones"><button class="btn" data-m="cerrar">Cerrar</button></div>`;
    box.querySelectorAll("[data-p]").forEach(b => b.onclick = async () => {
      await guardar({premios: {[b.dataset.p]: b.dataset.v === "1" ? hoy : null}});
      pintarN();
    });
    box.querySelectorAll("[data-m=cerrar]").forEach(b => b.onclick = () => { box.hidden = true; });
  };
  pintarN();
}

/* ---------- distritos del callejero ---------- */
function abrirDistritos(fecha) {
  const box = $("#modal");
  const elegidos = new Set((st.calle && st.calle.sel) || []);
  const veces = {};
  for (const r of Object.values(st.dias)) for (const x of (r && r.cal) || []) veces[x] = (veces[x] || 0) + 1;
  const pintarD = () => {
    box.hidden = false;
    box.querySelector(".hoja").innerHTML = `<h2>¿Qué distritos estás estudiando?</h2>
      <p class="nota">Marca todos los que quieras: si los estudias de arrastre, déjalos marcados y se quedan para los próximos días. Al marcar el callejero se apunta lo que estudiaste.</p>
      <div class="chips distritos">${E.FOCOS_CALLEJERO.map(n => `<button class="${elegidos.has(n) ? "on" : ""}" data-d="${esc(n)}">${esc(n)}${veces[n] ? `<small>${veces[n]} ${veces[n] === 1 ? "día" : "días"}</small>` : ""}</button>`).join("")}</div>
      <div class="acciones"><button class="btn sec" data-m="limpiar">Quitar todos</button><button class="btn" data-m="ok">Guardar</button></div>`;
    box.querySelectorAll("[data-d]").forEach(b => b.onclick = () => { const n = b.dataset.d; elegidos.has(n) ? elegidos.delete(n) : elegidos.add(n); pintarD(); });
    box.querySelector("[data-m=limpiar]").onclick = () => { elegidos.clear(); pintarD(); };
    box.querySelector("[data-m=ok]").onclick = () => {
      box.hidden = true;
      const sel = E.FOCOS_CALLEJERO.filter(n => elegidos.has(n));
      const parche = {calle: {sel}};
      // Si ese día ya habías marcado el callejero, se actualiza lo apuntado.
      const r = st.dias[fecha];
      if (r && r.c && r.c[4]) parche.dias = {[fecha]: {cal: sel}};
      guardar(parche);
    };
  };
  pintarD();
}

/* ---------- cuánto has tardado ---------- */
function abrirTiempo(fecha, previsto, actual) {
  const box = $("#modal");
  box.hidden = false;
  const v0 = actual ?? previsto;
  box.querySelector(".hoja").innerHTML = `<h2>¿Cuánto has tardado?</h2>
    <p class="nota">Previsto: ${E.textoMin(previsto)}. Con lo que de verdad tardas, la app ajusta el tiempo de lo que te queda y la fecha de tus vueltas.</p>
    <div class="tiempo-real"><button class="btn sec" data-d="-15">−15</button><label><input id="minReal" type="number" inputmode="numeric" min="1" max="600" value="${v0}"> min</label><button class="btn sec" data-d="15">+15</button></div>
    <div class="acciones"><button class="btn sec" data-m="omitir">Ahora no</button><button class="btn" data-m="ok">Guardar</button></div>`;
  const inp = box.querySelector("#minReal");
  box.querySelectorAll("[data-d]").forEach(b => b.onclick = () => { inp.value = Math.max(1, (+inp.value || 0) + +b.dataset.d); });
  box.querySelector("[data-m=omitir]").onclick = () => { box.hidden = true; };
  box.querySelector("[data-m=ok]").onclick = () => { const m = +inp.value; box.hidden = true; if (m > 0) guardar(E.tiempoReal(st, fecha, m)); };
}

/* ---------- eventos ---------- */
function enlazar() {
  const hoy = HOY();
  document.querySelectorAll("[data-tick]").forEach(b => b.onclick = () => {
    const fecha = ui.fecha || hoy, i = +b.dataset.tick;
    const rec = st.dias[fecha] || {};
    const valor = !(rec.c && rec.c[i]);
    if (navigator.vibrate && valor) navigator.vibrate(12);
    ui.marcado = valor ? i : null;
    const d = i === E.I_ESTUDIO && valor ? E.dia(st, hoy, fecha) : null;
    const parche = E.marcar(st, hoy, fecha, i, valor);
    if (i === 4) parche.dias[fecha].cal = valor ? ((st.calle && st.calle.sel) || []) : null;
    guardar(parche);
    if (d && d.tipo === "estudio" && d.plan && d.plan.length) abrirTiempo(fecha, d.min);
  });
  document.querySelectorAll("[data-a]").forEach(b => b.onclick = e => {
    e.stopPropagation();
    const a = b.dataset.a, base = ui.fecha || hoy;
    if (a === "editObj") { abrirObjetivo(+b.dataset.i); return; }
    if (a === "nuevoObj") { abrirObjetivo(null); return; }
    if (a === "diaMenos") { ui.fecha = E.sumaDias(base, -1); pintar(); entrar(-1); }
    else if (a === "diaMas") { ui.fecha = E.sumaDias(base, 1); pintar(); entrar(1); }
    else if (a === "diaHoy") { ui.fecha = null; pintar(); entrar(0); }
    else if (a === "irObj") {
      const li = document.querySelector(`[data-obj="${b.dataset.i}"]`);
      if (li) { li.scrollIntoView({behavior: quieto() ? "auto" : "smooth", block: "center"}); li.classList.add("senalado"); setTimeout(() => li.classList.remove("senalado"), 1600); }
    }
    else if (a === "repasar") abrirRepaso(b.dataset.id);
    else if (a === "apuntarTest") abrirTest(b.dataset.k);
    else if (a === "segTem") { ui.segTem = b.dataset.k; pintar(); entrar(0); }
    else if (a === "segConv") { ui.segConv = b.dataset.k; ui.marcarLeidas = true; pintar(); entrar(0); }
    else if (a === "semMenos") { ui.semana = E.sumaDias(ui.semana || E.lunes(hoy), -7); pintar(); entrar(-1); }
    else if (a === "semMas") { ui.semana = E.sumaDias(ui.semana || E.lunes(hoy), 7); pintar(); entrar(1); }
    else if (a === "editSemana") abrirSemana(b.dataset.m);
    else if (a === "semanaSig") abrirSemana(E.lunes(E.sumaDias(hoy, 1)));
    else if (a === "verDia") { ui.fecha = b.dataset.f === hoy ? null : b.dataset.f; ir("hoy"); }
    else if (a === "abrirTema") { const k = b.dataset.k; ui.abierto[k] = !ui.abierto[k]; ui.recien = ui.abierto[k] ? k : null; pintar(); }
    else if (a === "irA") {
      if (confirm("¿Empezar el plan por esta parte? Todo lo anterior de esta vuelta cuenta como estudiado.")) guardar(E.irA(st, hoy, b.dataset.t, b.dataset.id));
    } else if (a === "tiempoReal") {
      abrirTiempo(b.dataset.f, E.dia(st, hoy, b.dataset.f).min, +b.dataset.m);
    } else if (a === "noEntra") {
      const t = b.dataset.t, n = +b.dataset.n;
      if (b.dataset.v === "1" && !confirm("¿Quitar esta parte de todas las vueltas? (No entra por decreto o no la estudias)")) return;
      guardar(E.noEntra(t, n, {key: b.dataset.key}, b.dataset.v === "1"));
    } else if (a === "foco") {
      elegirYEmpezar(b.dataset.t, b.dataset.item);
    } else if (a === "hastaAqui") {
      abrirHastaAqui(b.dataset.f || null, b.dataset.id, b.dataset.t);
    } else if (a === "reintentar3d") {
      location.reload();
    } else if (a === "tiempoTema") {
      const r = prompt("¿Cuántos minutos de estudio te ha llevado este tema en esta vuelta? (déjalo vacío para volver a lo que calcula la app)", b.dataset.m && b.dataset.m !== "0" ? b.dataset.m : "");
      if (r === null) return;
      const n = Math.round(+String(r).replace(",", ".").replace(/[^\d.]/g, ""));
      guardar({tiemposManual: {[b.dataset.k]: r.trim() && n > 0 ? n : null}});
    } else if (a === "focoLibre") {
      elegirYEmpezar("estudio", null, true);
    } else if (a === "olvidado") {
      abrirOlvidado();
    } else if (a === "editarParque") {
      ui.editarParque = !ui.editarParque; pintar();
    } else if (a === "tienda") {
      abrirTienda();
    } else if (a === "comprar") {
      const it = E.TIENDA.find(x => x.id === b.dataset.id), est = E.estadisticas(st, hoy);
      if (it && est.monedas >= it.precio && confirm(`¿Comprar ${it.nombre} por ${it.precio} monedas?`)) guardar({parque: {compras: {[it.id]: hoy}}});
    } else if (a === "selObj") {
      guardar({parque: {sel: b.dataset.id}});
    } else if (a === "niveles") {
      abrirNiveles();
    } else if (a === "distritos") {
      abrirDistritos(b.dataset.f);
    } else if (a === "verConv") {
      ir("convocatorias");
    } else if (a === "filtroConv") {
      ui.filtroConv = b.dataset.f; pintar();
    } else if (a === "visto") {
      guardar(E.visto(st, hoy, b.dataset.t, +b.dataset.n, b.dataset.v === "1"));
    } else if (a === "quitarPdf") {
      const k = b.dataset.k, lista = [...(st.materiales[k] || [])], [d] = lista.splice(+b.dataset.i, 1);
      if (d && confirm(`¿Quitar «${d.doc}» del tema? La vuelta se recalcula.`))
        guardar({materiales: {[k]: lista}, cambios: [...st.cambios, {id: "u" + Date.now().toString(36), fecha: hoy, texto: `Quitado «${d.doc}» del tema ${k.slice(3)}.`}]});
    } else if (a === "leidoCambios") {
      const leidos = {};
      for (const c of [...CAMBIOS, ...st.cambios]) leidos[c.id] = 1;
      guardar({leidos, etaVista: b.dataset.eta || null});
    } else if (a === "renombrar") {
      const k = b.dataset.k, n = prompt("Título del tema (según la convocatoria del SPEIS de Sevilla):", st.titulos[k] || "");
      if (n !== null) guardar({titulos: {[k]: n.trim() || null}});
    } else if (a === "ajustes") ir("ajustes");
    else if (a === "base") guardar(E.fijarBase(st, hoy));
    else if (a === "salir") store.salir();
  });
  document.querySelectorAll("[data-tema]").forEach(b => b.onclick = () => { ponerTema(b.dataset.tema); pintar(); });
  document.querySelectorAll("input[name=ritmo]").forEach(r => r.onchange = () => guardar({ritmo: r.value}));
  const ex = $("#examen"); if (ex) ex.onchange = () => guardar({examen: ex.value || null});
  enlazarGrafica();
  const cu = $("#calleUrl"); if (cu) cu.onchange = () => guardar({callejeroUrl: cu.value.trim()});
  const td = $("#tiempoDia"); if (td) td.onchange = () => { const f = ui.fecha || hoy; guardar({dias: {[f]: {...(st.dias[f] || {}), h: td.value ? +td.value : null}}}); };
  document.querySelectorAll("[data-subir]").forEach(inp => inp.onchange = () => { if (inp.files[0]) subirPdf(inp.dataset.subir, inp.files[0]); });
}
function ir(v) {
  if (v === "convocatorias") {
    // Lo nuevo se resalta en esta visita; la próxima vez ya cuenta como visto.
    ui.convLeidasAntes = {...(st.convLeidas || {})};
    ui.marcarLeidas = true;
    const n = novPorApartado(); // se abre por donde hay algo nuevo
    ui.segConv = n.mias ? "mias" : n.sevilla ? "sevilla" : n.espana ? "espana" : "mias";
    cargarConv();
  }
  const antes = ORDEN.indexOf(ui.vista), ahora = ORDEN.indexOf(v);
  ui.vista = v; if (v !== "semana") ui.semana = null; pintar(); window.scrollTo(0, 0);
  entrar(Math.sign(ahora - antes));
}
document.querySelectorAll("nav.tabs button").forEach(b => b.onclick = () => { if (b.dataset.v === "hoy") ui.fecha = null; ir(b.dataset.v); });
$("#btnAjustes").onclick = () => ir("ajustes");

const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
main();
setTimeout(cargarConv, 300);
$("#modal").addEventListener("click", e => { if (e.target === e.currentTarget && e.currentTarget.dataset.cerrable) e.currentTarget.hidden = true; });
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("#modal").hidden && $("#modal").dataset.cerrable) $("#modal").hidden = true; });
new MutationObserver(() => { if ($("#modal").hidden) delete $("#modal").dataset.cerrable; }).observe($("#modal"), {attributes: true, attributeFilter: ["hidden"]});
// Modelos 3D del parque: se cargan en segundo plano; mientras tanto (o sin WebGL) se ven iconos sencillos.
P3.cargar().then(() => { if (st) pintar(); if (foco) pintarFoco(); }).catch(() => { if (st) pintar(); });
foco = leerFoco(); if (foco) pintarFoco(); // para el aviso de novedades en la pestaña
