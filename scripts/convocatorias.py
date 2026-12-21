#!/usr/bin/env python3
"""Actualiza data/convocatorias.json (lo ejecuta cada día .github/workflows/convocatorias.yml).

- España: revisa la sección II.B del BOE (oposiciones y concursos) de los últimos días con los datos abiertos del BOE y
  se queda con las plazas de Bombero/a de turno libre (oposición o concurso-oposición). Nada de promoción interna ni
  movilidad. Calcula el fin del plazo de instancias.
- Mis convocatorias (data/mis_convocatorias.json): apunta como novedad cualquier anuncio del BOE que las nombre y avisa
  cuando cambia alguna de las páginas oficiales que se vigilan.

Solo usa la biblioteca estándar. Uso: python3 scripts/convocatorias.py [--dias N]
"""
import hashlib, html, json, os, re, ssl, sys, time, urllib.request
from urllib.parse import urljoin
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
SALIDA = RAIZ / "data" / "convocatorias.json"
REVISADOS = RAIZ / "data" / "revisados.json"  # anuncios ya mirados (para no volver a descargarlos)
MIAS = RAIZ / "data" / "mis_convocatorias.json"
UA = {"User-Agent": "Mozilla/5.0 (compatible; Pokeplanificador/1.0; convocatorias de bombero)",
      "Accept": "application/json, text/html;q=0.9, */*;q=0.8", "Accept-Language": "es-ES,es;q=0.9"}
# Conexión segura con los certificados del sistema y los intermedios que algunas webs oficiales no envían
# (p. ej. la del Ayuntamiento de Alcalá de Guadaíra): sin ellos su web «no existe» para la revisión.
CTX = ssl.create_default_context()
try:
    CTX.load_verify_locations(str(Path(__file__).resolve().parent / "certs" / "intermedios.pem"))
except Exception:
    pass
FALLOS = []  # fuentes que no se han podido leer en esta revisión (se muestran en la app y se reintentan)
NUM = {"una": 1, "un": 1, "dos": 2, "tres": 3, "cuatro": 4, "cinco": 5, "seis": 6, "siete": 7, "ocho": 8, "nueve": 9,
       "diez": 10, "once": 11, "doce": 12, "trece": 13, "catorce": 14, "quince": 15, "dieciséis": 16, "diecisiete": 17,
       "dieciocho": 18, "diecinueve": 19, "veinte": 20, "veintiuna": 21, "veintiuno": 21, "veintidós": 22, "veintitrés": 23, "veinticuatro": 24, "veinticinco": 25, "veintiséis": 26, "veintisiete": 27,
       "veintiocho": 28, "veintinueve": 29,
       "treinta": 30, "cuarenta": 40, "cincuenta": 50, "sesenta": 60, "setenta": 70, "ochenta": 80, "noventa": 90, "cien": 100}
# Festivos nacionales (para contar días hábiles; los autonómicos y locales no se tienen en cuenta: la fecha es aproximada).
FESTIVOS = {"01-01", "01-06", "05-01", "08-15", "10-12", "11-01", "12-06", "12-08", "12-25"}
# Días sin BOP de Sevilla (festivos nacionales, de Andalucía y de Sevilla). Su web corta la conexión esos días en vez de
# decir que no hay boletín, así que sin esta lista salían como «no se pudo leer».
SIN_BOP_SEVILLA = {"2026-01-01", "2026-01-06", "2026-02-28", "2026-04-02", "2026-04-03", "2026-05-01", "2026-06-04",
                   "2026-08-15", "2026-10-12", "2026-11-02", "2026-12-07", "2026-12-08", "2026-12-25",
                   "2027-01-01", "2027-01-06", "2027-03-01", "2027-03-25", "2027-03-26", "2027-05-01", "2027-05-27",
                   "2027-08-16", "2027-10-12", "2027-11-01", "2027-12-06", "2027-12-08", "2027-12-25"}
hay_bop = lambda f: f.weekday() < 5 and f.isoformat() not in SIN_BOP_SEVILLA
BOMBERO = re.compile(r"bomber[oa]s?(?:/a)?\b|conductor[a]?[-/ ]bomber|bombero[a]?[-/ ]conductor", re.I)
NO_VALE = re.compile(r"promoci[oó]n interna|movilidad|cabo|sargento|suboficial|oficial|inspector|jef[ea]|intendente|mando|"
                     r"m[eé]dic|enfermer|psic[oó]log|ingenier|arquitect|t[eé]cnic", re.I)


def get(url, binario=False, timeout=30, intentos=3):
    """Descarga con reintentos: los boletines y sedes fallan a ratos (cortes, tiempos de espera)."""
    ultimo = None
    for i in range(intentos):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
                b = r.read()
            return b if binario else b.decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            if e.code in (403, 404, 410):
                raise
            ultimo = e
        except Exception as e:
            ultimo = e
        time.sleep(3 + 5 * i)
    raise ultimo


def items_2b(fecha):
    """Anuncios de la sección II.B del BOE de un día: [(id, titulo, departamento)]."""
    try:
        d = json.loads(get(f"https://www.boe.es/datosabiertos/api/boe/sumario/{fecha:%Y%m%d}"))
    except urllib.error.HTTPError as e:
        if e.code != 404:  # 404: ese día no hay BOE (domingos)
            FALLOS.append(f"BOE del {fecha:%d/%m}")
        return []
    except Exception:
        FALLOS.append(f"BOE del {fecha:%d/%m}")
        return []
    out = []

    def lista(x):
        return x if isinstance(x, list) else [x] if x else []

    for diario in lista(d.get("data", {}).get("sumario", {}).get("diario")):
        for sec in lista(diario.get("seccion")):
            if sec.get("codigo") != "2B":
                continue
            for dep in lista(sec.get("departamento")):
                its = lista(dep.get("item"))
                for ep in lista(dep.get("epigrafe")):
                    its += lista(ep.get("item"))
                for it in its:
                    out.append((it["identificador"], it["titulo"], dep.get("nombre", "")))
    return out


def texto_boe(ident):
    x = get(f"https://www.boe.es/diario_boe/xml.php?id={ident}")
    notas = [html.unescape(re.sub(r"<[^>]+>", "", n)) for n in re.findall(r"<nota[^>]*>(.*?)</nota>", x, re.S)]
    parrafos = [html.unescape(re.sub(r"<[^>]+>", "", p)).strip() for p in re.findall(r"<p[^>]*>(.*?)</p>", x, re.S)]
    pub = re.search(r"<fecha_publicacion>(\d{8})</fecha_publicacion>", x)
    return notas, parrafos, pub.group(1) if pub else None


def fin_plazo(pub, n, tipo):
    d = datetime.strptime(pub, "%Y%m%d").date()
    if tipo.startswith("natural"):
        f = d + timedelta(days=n)
    else:
        f, k = d, 0
        while k < n:
            f += timedelta(days=1)
            if f.weekday() < 5 and f.strftime("%m-%d") not in FESTIVOS:
                k += 1
    return f.isoformat()


def plazas_de(p):
    pal = "|".join(sorted(NUM, key=len, reverse=True))
    m = re.search(r"\b(\d+|(?:" + pal + r")(?:\s+y\s+(?:" + pal + r"))?)\s+plazas?\b", p, re.I)
    if not m:
        return None
    v = m.group(1).lower()
    if v.isdigit():
        return int(v)
    return sum(NUM.get(x, 0) for x in re.split(r"\s+y\s+", v)) or None


def analizar(ident, titulo, dep):
    notas, parrafos, pub = texto_boe(ident)
    todo = " ".join(notas + parrafos)
    if not BOMBERO.search(todo):
        return None
    # Párrafos (o notas) que convocan plazas de bombero válidas: turno libre por oposición o concurso-oposición.
    validas, sistemas, plazas, plazas_notas = [], set(), 0, 0
    for p in parrafos + notas:
        if not BOMBERO.search(p) or not re.search(r"plaza", p, re.I):
            continue
        antes = p[:BOMBERO.search(p).start()]
        if NO_VALE.search(antes) or re.search(r"promoci[oó]n interna|movilidad", p, re.I):
            continue
        if re.search(r"concurso[- ]oposici[oó]n", p, re.I):
            sistemas.add("Concurso-oposición")
        elif re.search(r"oposici[oó]n", p, re.I):
            sistemas.add("Oposición libre")
        elif re.search(r"\bconcurso\b", p, re.I):
            continue  # solo concurso (sin oposición): no
        validas.append(p)
        if p in notas:
            plazas_notas += plazas_de(p) or 0
        else:
            plazas += plazas_de(p) or 0
    plazas = plazas or plazas_notas  # las notas del BOE repiten el texto: no se suman dos veces
    if not validas:
        return None
    org = re.search(r",\s*(?:del|de la|de los|de las)\s+(.+?),\s*(?:referente|por la que|sobre|relativa)", titulo)
    organismo = org.group(1) if org else dep
    prov = re.findall(r"\(([^()]+)\)", organismo) or re.findall(r"\bde\s+((?:[A-ZÁÉÍÓÚÑ][\wáéíóúñü'-]*)(?:\s+(?:de\s+)?[A-ZÁÉÍÓÚÑ][\wáéíóúñü'-]*)*)$", organismo)
    plazo = re.search(r"plazo de presentaci[oó]n de (?:solicitudes|instancias)[^.]*?(\w+)\s+d[ií]as\s+(h[aá]biles|naturales)", todo, re.I)
    fin = None
    plazo_txt = None
    if plazo and pub:
        n = plazo.group(1).lower()
        n = int(n) if n.isdigit() else NUM.get(n)
        if n:
            tipo = "naturales" if plazo.group(2).lower().startswith("n") else "hábiles"
            plazo_txt = f"{n} días {tipo} desde el día siguiente a la publicación en el BOE"
            fin = fin_plazo(pub, n, tipo)
    bases = next((n.split(":", 1)[1].strip() for n in notas if n.lower().startswith("bases")), None)
    return {
        "id": ident, "fecha": f"{pub[:4]}-{pub[4:6]}-{pub[6:]}" if pub else None, "titulo": titulo,
        "organismo": re.sub(r"\s*\([^()]*\)\s*$", "", organismo), "provincia": prov[-1] if prov else None,
        "plazas": plazas or None, "sistema": " / ".join(sorted(sistemas)) or "Oposición",
        "detalle": validas[0][:400], "bases": bases, "plazo": plazo_txt, "fin": fin,
        "url": f"https://www.boe.es/diario_boe/txt.php?id={ident}", "fuente": "BOE", "fase": "plazo",
    }


def boja_item(anio, num, n):
    """Título, fecha, PDF y texto de un anuncio del BOJA (None si no existe)."""
    try:
        pag = get(f"https://www.juntadeandalucia.es/boja/{anio}/{num}/{n}.html", timeout=30)
    except Exception:
        return None
    tit = re.search(r"<title>(.*?)</title>", pag, re.S)
    tit = html.unescape(re.sub(r"\s+", " ", tit.group(1))).strip() if tit else ""
    t = re.sub(r"\s+", " ", html.unescape(re.sub(r"<script.*?</script>|<style.*?</style>|<[^>]+>", " ", pag, flags=re.S)))
    fecha = re.search(r"Bolet[ií]n n[uú]mero \d+ de (\d{2})/(\d{2})/(\d{4})", t)
    pdf = re.search(r'href="(BOJA\d\d-[^"]+\.pdf)"', pag)
    return {"titulo": tit, "texto": t, "fecha": f"{fecha.group(3)}-{fecha.group(2)}-{fecha.group(1)}" if fecha else None,
            "url": f"https://www.juntadeandalucia.es/boja/{anio}/{num}/{n}.html",
            "pdf": f"https://www.juntadeandalucia.es/boja/{anio}/{num}/{pdf.group(1)}" if pdf else None}


def boja_bases(desde, hasta=None):
    """Revisa los boletines del BOJA a partir del número `desde` y devuelve (convocatorias de bases de bombero, último número)."""
    anio = date.today().year
    out, num, ultimo = [], desde, desde - 1
    while True:
        primero = boja_item(anio, num, 1)
        if not primero:
            break
        items = [primero]
        n = 2
        with ThreadPoolExecutor(6) as ex:
            while True:
                lote = list(ex.map(lambda k: boja_item(anio, num, k), range(n, n + 12)))
                items += [x for x in lote if x]
                if any(x is None for x in lote):
                    break
                n += 12
        for i, it in enumerate(items):
            t = it["titulo"]
            if not re.search(r"bases|convocatoria|proceso selectivo", t, re.I):
                continue
            # Solo bases de entidades locales (ayuntamientos, consorcios, diputaciones...), no nombramientos ni listados.
            if not re.search(r"ayuntamiento|consorcio|diputaci[oó]n|mancomunidad|agencia|bomberos|SPEIS", t, re.I):
                continue
            if re.search(r"\bnombra|ofertan vacantes|listado|relaci[oó]n definitiva|adjudica|admitid|tribunal", t, re.I):
                continue
            # O el título habla de bomberos, o es de un servicio de bomberos y el texto convoca plazas de bombero.
            cuerpo = it.get("texto", "")
            if not BOMBERO.search(t) and not (re.search(r"extinci[oó]n de incendios|bomberos|SPEIS|SPEIS", t, re.I) and BOMBERO.search(cuerpo)):
                continue
            if re.search(r"promoci[oó]n interna", t, re.I) and not re.search(r"turno libre|oposici[oó]n libre", t, re.I):
                continue
            mb = BOMBERO.search(t)
            if mb and re.search(r"\b(cabo|sargento|suboficial|oficial|inspector|jef[ea])\b", t[:mb.start()], re.I):
                continue
            org = re.search(r",\s*(?:del|de la|de los)\s+(.+?),\s*(?:de|por|relativo|sobre|referente)", t)
            organismo = org.group(1) if org else "Andalucía"
            sistema = "Concurso-oposición" if re.search(r"concurso[- ]oposici", t, re.I) else "Oposición libre"
            out.append({"id": f"BOJA-{anio}-{num}-{it['url'].rsplit('/', 1)[-1].split('.')[0]}", "fecha": it["fecha"], "titulo": t,
                        "organismo": re.sub(r"\s*\([^()]*\)\s*$", "", organismo), "provincia": "Andalucía",
                        "plazas": plazas_de(t) or plazas_de(next((x for x in re.split(r"(?<=\.) ", cuerpo) if BOMBERO.search(x) and re.search(r"plaza", x, re.I)), "")),
                        "sistema": sistema, "detalle": t[:400], "bases": f"BOJA n.º {num}",
                        "plazo": None, "fin": None, "fase": "bases", "fuente": "BOJA", "url": it["url"], "pdf": it.get("pdf")})
        ultimo = num
        num += 1
        if num - desde > 80 or (hasta and num > hasta):
            break
    return out, ultimo


_BOPSE = {}
def bop_sevilla_dia(f):
    """Anuncios del BOP de Sevilla de un día: [{url, titulo, org}] (vacío si no hay boletín o no se puede leer)."""
    if f in _BOPSE:
        return _BOPSE[f] or []
    u = f"https://bopsevilla.dipusevilla.es/publica/consulta-de-bops/buscador/BOP-{f:%d-%m-%Y}/"
    out = []
    try:
        pag = get(u, timeout=30, intentos=3)
    except Exception:
        _BOPSE[f] = None  # no se ha podido leer: se vuelve a intentar en las próximas revisiones
        return out
    # Cada anuncio tiene uno o varios enlaces; su título se busca en el texto de antes y de después del enlace y se
    # queda el que más se parece a la dirección (que se forma con el propio título). Así no se mezclan anuncios.
    import unicodedata
    norm = lambda t: re.sub(r"[^a-z0-9 ]", " ", unicodedata.normalize("NFD", t).encode("ascii", "ignore").decode().lower())
    enlaces = list(re.finditer(r'<a[^>]+href="([^"]*/buscador-anuncios/anuncio/[^"]*)"[^>]*>(.*?)</a>', pag, re.I | re.S))
    ruido = re.compile(r"^(ir al detalle|ver|ver m[aá]s|descargar|pdf|anuncio|BOP-SE-[\d-]+|\d[\d/ .-]*|p[aá]g\S*.*)$", re.I)
    def textos(a, b):
        trozo = re.sub(r"<script.*?</script>|<style.*?</style>", " ", pag[a:b], flags=re.S)
        ts = [html.unescape(re.sub(r"\s+", " ", x)).strip() for x in re.split(r"<[^>]+>", trozo)]
        return [x for x in ts if x and not ruido.match(x) and re.search(r"[A-Za-zÁÉÍÓÚáéíóúñÑ]{3}", x)]
    vistos = set()
    for i, m in enumerate(enlaces):
        url = urljoin(u, html.unescape(m.group(1)))
        if url in vistos:
            continue
        vistos.add(url)
        slug = url.rstrip("/").rsplit("/", 1)[-1]
        pal = {w for w in norm(slug.replace("-", " ")).split() if len(w) > 3}
        ini = enlaces[i - 1].end() if i else max(0, m.start() - 3000)
        fin = enlaces[i + 1].start() if i + 1 < len(enlaces) else min(len(pag), m.end() + 3000)
        mejor, puntos, seg = "", 0, []
        for parte in (textos(ini, m.start()), [html.unescape(re.sub(r"<[^>]+>", " ", m.group(2))).strip()], textos(m.end(), fin)):
            for t in parte:
                if len(t) < 20:
                    continue
                pts = len(pal & set(norm(t).split()))
                if pts > puntos:
                    mejor, puntos, seg = t, pts, parte
        if puntos < 2:
            s2 = slug.replace("-", " ")
            mejor, seg = s2[:1].upper() + s2[1:], textos(ini, m.start())
        # Organismo: el último texto corto que aparece antes del enlace (encabezado del bloque).
        antes = [x for x in textos(ini, m.start()) if x != mejor and len(x) < 90 and not re.match(r"(resultados|p[aá]gina|mostrando|anterior|siguiente)\b", x, re.I)]
        out.append({"url": url, "titulo": mejor, "org": antes[-1] if antes else ""})
    _BOPSE[f] = out
    return out


def tablon_gestiona(url):
    """Anuncios del tablón de una sede electrónica de esPublico Gestiona (…sedelectronica.es/board):
    [{titulo, expediente, fecha (ISO), url}]. Lanza excepción si no se puede leer."""
    pag = get(url, timeout=20, intentos=1)  # suele estar bloqueado desde fuera de España (se intenta una vez por revisión)
    out = []
    for fila in re.findall(r"<tr>(.*?)</tr>", pag, re.S):
        m = re.search(r'href="([^"]*(?:preview|view)-document/[^"]+)"[^>]*title="([^"]*)"', fila)
        if not m:
            continue
        celda = lambda k: html.unescape(re.sub(r"<[^>]+>|\s+", " ", (re.search(rf'data-label="{k}"[^>]*>(.*?)</td>', fila, re.S) or [None, ""])[1])).strip()
        f = re.search(r"(\d{2})/(\d{2})/(\d{4})", celda("Fecha de Publicaci[oó]n"))
        out.append({"url": urljoin(url, html.unescape(m.group(1))), "titulo": html.unescape(m.group(2)).strip(),
                    "expediente": celda("Expediente"), "descripcion": celda("Descripci[oó]n"),
                    "fecha": f"{f.group(3)}-{f.group(2)}-{f.group(1)}" if f else None})
    return out


# Recopilatorio nacional de convocatorias de bombero (todas las provincias y boletines autonómicos: DOGC, BOCM, BOTHA,
# BOP...). Sirve para lo que no pasa por el BOE; cada ficha enlaza siempre al boletín oficial de origen.
CANAL = "https://www.canaloposiciones.com/ultimas_oposiciones_bombero-pro56ap1.htm"
SEVILLA_RRHH = ("https://www.sevilla.org/servicios/empleo/servicio-de-recursos-humanos/convocatorias-oposiciones-concursos/"
                "ayuntamiento-de-sevilla/funcionario/acceso-libre")
CANAL_NO = re.compile(r"promoci[oó]n interna|movilidad|cabo|sargento|suboficial|oficial|inspector|jef[ea]|intendente|mando|"
                      r"conductor[a]? mec[aá]nic|operador|m[eé]dic|enfermer|forestal|bolsa", re.I)


def canal_bombero():
    """Convocatorias de bombero/a de turno libre de toda España: [{id, fecha, titulo, organismo, ...}]."""
    pag = get(CANAL, timeout=40)
    out = []
    bloques = re.split(r'<div id="(\d+)" class="d-flex text-muted pt-3', pag)
    for i in range(1, len(bloques) - 1, 2):
        ident, b = bloques[i], bloques[i + 1][:6000]
        limpio = lambda x: html.unescape(re.sub(r"<[^>]+>|\s+", " ", x)).strip()
        campo = lambda k: limpio((re.search(rf"<strong>{k}:\s*</strong>(.*?)</span>", b, re.S) or [None, ""])[1])
        tit = limpio((re.search(r"<strong[^>]*>(.*?)</strong>", b, re.S) or [None, ""])[1])
        fpub = re.search(r"Fecha publicaci[oó]n:\s*(\d{2})/(\d{2})/(\d{4})", b)
        plazo = limpio((re.search(r"Plazo inscripci[oó]n:\s*(.*?)</span>", b, re.S) or [None, ""])[1])
        origen = re.search(r'<strong>Origen:\s*</strong>\s*<a[^>]+href="([^"]+)"[^>]*>(.*?)</a>', b, re.S)
        if not (tit and fpub and BOMBERO.search(tit)) or CANAL_NO.search(tit):
            continue
        url, fuente = (html.unescape(origen.group(1)), limpio(origen.group(2))) if origen else (CANAL, "Recopilatorio")
        if "boe.es" in url:
            continue  # lo del BOE ya se revisa directamente
        fecha = f"{fpub.group(3)}-{fpub.group(2)}-{fpub.group(1)}"
        boletin = fuente.split()[0] if fuente else ""
        m = re.search(r"(\w+)\s+d[ií]as\s+(h[aá]biles|naturales)", plazo, re.I)
        n = (int(m.group(1)) if m.group(1).isdigit() else NUM.get(m.group(1).lower())) if m else None
        # El plazo solo se calcula si cuenta desde este mismo boletín; si cuenta desde el BOE, son las bases y el
        # plazo se abrirá con el anuncio del BOE (que la revisión detecta aparte).
        desde_este = bool(boletin) and boletin.lower() in plazo.lower() and not re.search(r"\bBOE\b|Bolet[ií]n Oficial del Estado", plazo, re.I)
        fin = fin_plazo(fecha.replace("-", ""), n, "naturales" if m and m.group(2).lower().startswith("n") else "hábiles") if (n and desde_este) else None
        organismo = campo("Convocante") or tit
        plazas = re.search(r"(\d+)\s+plazas?", tit)
        out.append({"id": f"CANAL-{ident}", "fecha": fecha, "titulo": tit, "organismo": organismo,
                    "provincia": campo("Ámbito") or None, "plazas": int(plazas.group(1)) if plazas else None,
                    "sistema": campo("Tipo") or "Oposición", "detalle": tit, "bases": fuente, "plazo": plazo or None,
                    "fin": fin, "url": url, "fuente": fuente or "Recopilatorio", "fase": "plazo" if fin else "bases"})
    return out


def clave_anuncio(x):
    import unicodedata
    t = unicodedata.normalize("NFD", x["titulo"]).encode("ascii", "ignore").decode().lower()
    return x["fecha"] + re.sub(r"[^a-z0-9]", "", t)[:90]


def radar_sevilla(fechas, previos):
    """Todo lo de bomberos (turno libre) del BOP de Sevilla en esas fechas: bases, listas, tribunal, exámenes..."""
    vistos = {x["url"] for x in previos}
    por_url = {x["url"]: x for x in previos}
    nuevos = []
    for f in fechas:
        for a in bop_sevilla_dia(f):
            # Si ya estaba, se mejora el título y el organismo con la lectura nueva.
            if a["url"] in por_url and a["titulo"] and len(a["titulo"]) >= len(por_url[a["url"]]["titulo"]) - 5:
                por_url[a["url"]]["titulo"] = a["titulo"]
                por_url[a["url"]]["org"] = a["org"] or por_url[a["url"]].get("org", "")
            t = a["titulo"] + " " + a["url"].rsplit("/anuncio/", 1)[-1].replace("-", " ")
            if a["url"] in vistos or not re.search(r"bomber|extinci[oó]n de incendios|SPEIS", t, re.I):
                continue
            if re.search(r"promoci[oó]n interna", t, re.I) and not re.search(r"turno libre", t, re.I):
                continue
            if re.search(r"subvenci|ordenanza|licitaci|contrataci|presupuesto|suministro|obras? de|construcci[oó]n|tasa|precio p[uú]blico", t, re.I):
                continue
            if not re.search(r"plaza|convocatoria|bases|lista|admitid|tribunal|ejercicio|examen|calificaci|plantilla|puestos de trabajo|oferta de empleo", t, re.I):
                continue
            tipo = ("Lista" if re.search(r"\blista|admitid|excluid", t, re.I)
                    else "Plantilla" if re.search(r"modificaci[oó]n de la plantilla|plantilla municipal|relaci[oó]n de puestos|\bRPT\b|oferta de empleo", t, re.I)
                    else "Bases" if re.search(r"\bbases\b|convocatoria para la provisi", t, re.I) and not re.search(r"lista|admitid|tribunal", t, re.I)
                    else "Lista" if re.search(r"lista|admitid|excluid|relaci[oó]n", t, re.I)
                    else "Examen" if re.search(r"ejercicio|examen|prueba|fecha|calificaci|nota", t, re.I)
                    else "Tribunal" if re.search(r"tribunal", t, re.I) else "Anuncio")
            nuevos.append({"fecha": f.isoformat(), "org": a["org"], "titulo": a["titulo"] or "Anuncio", "tipo": tipo, "url": a["url"]})
            vistos.add(a["url"])
    return nuevos


def menciona(ident, claves, titulo=""):
    for _ in range(3):
        try:
            notas, parrafos, pub = texto_boe(ident)
            break
        except Exception:
            continue
    else:
        return False
    t = " ".join([titulo] + notas + parrafos)
    if re.search(r"promoci[oó]n interna", t, re.I) and not re.search(r"turno libre|oposici[oó]n libre", t, re.I):
        return False  # solo promoción interna: no es la tuya
    return all(re.search(c, t, re.I) for c in claves)


def main():
    dias = int(sys.argv[sys.argv.index("--dias") + 1]) if "--dias" in sys.argv else 5
    hoy = date.today()
    datos = json.loads(SALIDA.read_text()) if SALIDA.exists() else {}
    espana = {c["id"]: c for c in datos.get("espana", [])}
    espana_antes = set(espana)
    primera_vez = not datos
    revisados = json.loads(REVISADOS.read_text()) if REVISADOS.exists() else datos.get("revisados", {})
    mias = json.loads(MIAS.read_text())
    hechos_antes = {n.get("url") for c in mias for n in c.get("novedades", [])}
    # BOJA (Andalucía): bases de convocatorias de bombero en cuanto se publican, antes de que se abra el plazo en el BOE.
    boja_desde = datos.get("boja_ultimo", 0) + 1 or 1
    if "--boja-desde" in sys.argv:
        boja_desde = int(sys.argv[sys.argv.index("--boja-desde") + 1])
    try:
        nuevas_boja, boja_ultimo = boja_bases(boja_desde)
    except Exception as e:
        print("BOJA: error", e)
        FALLOS.append("BOJA")
        nuevas_boja, boja_ultimo = [], boja_desde - 1
    for c in nuevas_boja:
        espana.setdefault(c["id"], c)
        print("  + BOJA", c["organismo"], c["plazas"], c["fecha"])
    # Toda España: convocatorias de bombero de turno libre publicadas en boletines autonómicos y provinciales.
    try:
        for c in canal_bombero():
            if c["fecha"] < (hoy - timedelta(days=365)).isoformat():
                continue
            if c["id"] not in espana:
                print("  + España", c["fuente"], c["organismo"], c["plazas"], c["fecha"])
            espana[c["id"]] = {**espana.get(c["id"], {}), **c}
    except Exception as e:
        print("Recopilatorio nacional: error", e)
        FALLOS.append("Recopilatorio nacional de convocatorias")
    print(f"BOJA revisado hasta el n.º {boja_ultimo}")

    fechas = [hoy - timedelta(days=i) for i in range(dias)]
    # BOP de Sevilla: los días de la revisión y, además, cualquier día de las dos últimas semanas (de lunes a viernes, cuando sale)
    # que aún no se haya podido leer bien. Así un corte de su web no hace perder ningún anuncio.
    bop_ok = set(datos.get("bop_ok", []))
    dias_bop = sorted({*fechas, *[hoy - timedelta(days=i) for i in range(15)
                                  if hay_bop(hoy - timedelta(days=i)) and (hoy - timedelta(days=i)).isoformat() not in bop_ok]})
    with ThreadPoolExecutor(6) as ex:
        sumarios = list(ex.map(items_2b, fechas))
    with ThreadPoolExecutor(6) as ex:  # el BOP de Sevilla de esos días, en paralelo (con reintentos)
        list(ex.map(bop_sevilla_dia, dias_bop))
    nuevos = [(i, t, d) for s in sumarios for (i, t, d) in s if i not in revisados]
    print(f"{len(nuevos)} anuncios nuevos de la sección II.B en {dias} días")

    def revisar(x):
        i, t, d = x
        try:
            return i, analizar(i, t, d)
        except Exception as e:
            return i, "error"

    with ThreadPoolExecutor(6) as ex:
        res = list(ex.map(revisar, nuevos))
    for i, r in res:
        if r == "error":
            continue
        revisados[i] = hoy.isoformat()
        if r:
            espana[i] = r
            print("  +", r["organismo"], r["plazas"], r["sistema"], r["fin"])
    # Mis convocatorias: anuncios del BOE (cualquier sección II.B) que las nombran.
    hechos = {n["url"] for c in mias for n in c.get("novedades", [])}
    tablones = {}
    for c in mias:
        for claves in c.get("boe", []):
            for fecha, sumario in zip(fechas, sumarios):
                for (i, t, d) in sumario:
                    url = f"https://www.boe.es/diario_boe/txt.php?id={i}"
                    if url in hechos or not re.search(claves[0], t, re.I):
                        continue
                    if menciona(i, claves, t):
                        c.setdefault("novedades", []).append({"fecha": fecha.isoformat(), "texto": f"BOE: {t}", "url": url, "auto": True})
                        hechos.add(url)
                        # Convocatorias cuyo plazo se abre con el anuncio del BOE: se calcula el fin y se pone como fase.
                        if c.get("plazo_boe") and not c.get("fin"):
                            try:
                                r = analizar(i, t, d)
                            except Exception:
                                r = None
                            if r and r.get("fin"):
                                c["fin"] = r["fin"]
                                c["estado"] = f"Plazo de solicitudes abierto hasta el {r['fin']} (fecha calculada; confírmala en el BOE)"
                                c.setdefault("fases", []).append({"fecha": fecha.isoformat(), "texto": f"Anuncio en el BOE: abre el plazo ({r.get('plazo') or 'ver anuncio'})", "hecho": True, "url": url})
                                c["fases"].append({"fecha": r["fin"], "texto": "Fin del plazo de solicitudes (fecha calculada, sin festivos autonómicos ni locales)", "hecho": False})
        # BOP de Sevilla: anuncios del día cuyo título o bloque nombran el organismo y la plaza (p. ej. listas de
        # admitidos de Alcalá de Guadaíra). Se mira el sumario de cada día y se apunta el enlace directo al anuncio.
        bs = c.get("bop_sevilla")
        if bs:
            for f in dias_bop:
                for an in bop_sevilla_dia(f):
                    url, titulo = an["url"], an["titulo"]
                    if url in hechos or not re.search(bs["claves"], titulo + " " + url, re.I):
                        continue
                    if re.search(r"promoci[oó]n interna", titulo, re.I):
                        continue
                    if not re.search(bs["org"], titulo + " " + an["org"], re.I):
                        continue
                    c.setdefault("novedades", []).append({"fecha": f.isoformat(), "auto": True, "url": url,
                                                           "texto": f"BOP de Sevilla: {titulo or 'anuncio nuevo'}"})
                    hechos.add(url)

        # Tablón de la sede electrónica del organismo: muchas listas, fechas de examen y notas salen solo ahí (sin BOP).
        for tb in c.get("tablon", []):
            try:
                filas = tablon_gestiona(tb["url"])
            except Exception as e:
                # Las sedes de Gestiona cortan las conexiones desde fuera de España: no se cuenta como fallo del día
                # (la ficha lo explica y tiene un botón para abrir el tablón).
                tablones[tb["url"]] = "bloqueado"
                print("  tablón (bloqueado desde fuera de España):", tb["nombre"], e)
                continue
            tablones[tb["url"]] = "ok"
            for fila in filas:
                texto = f"{fila['titulo']} {fila['descripcion']}"
                if fila["url"] in hechos:
                    continue
                if not (re.search(tb["claves"], texto, re.I) or fila["expediente"] in tb.get("expedientes", [])):
                    continue
                if re.search(r"promoci[oó]n interna|movilidad", texto, re.I) and not re.search(r"turno libre", texto, re.I):
                    continue
                c.setdefault("novedades", []).append({"fecha": fila["fecha"] or hoy.isoformat(), "auto": True, "url": fila["url"],
                                                       "texto": f"{tb['nombre']}: {fila['titulo']}"})
                hechos.add(fila["url"])
                print("  + tablón", tb["nombre"], "|", fila["titulo"][:90])

        # Páginas oficiales que se vigilan: aviso si cambian.
        for v in c.get("vigilar", []):
            try:
                pag = get(v["url"], timeout=40)
            except Exception:
                FALLOS.append(v["nombre"])
                continue
            txt = re.sub(r"<script.*?</script>|<style.*?</style>", " ", pag, flags=re.S)
            # Documentos (PDF) enlazados en la página, con el texto de su enlace: cada uno nuevo es una novedad
            # con el enlace directo (listas de admitidos, tribunal, fechas, notas...).
            docs = {}
            for href, texto in re.findall(r'<a[^>]+href="([^"]+\.pdf[^"]*)"[^>]*>(.*?)</a>', txt, re.I | re.S):
                url = urljoin(v["url"], html.unescape(href))
                t = html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", texto))).strip()
                docs.setdefault(url, t)
            for href in re.findall(r'href="([^"]+\.pdf[^"]*)"', txt, re.I):
                docs.setdefault(urljoin(v["url"], html.unescape(href)), "")
            antes = v.get("pdfs")
            if antes is not None:
                for url, t in docs.items():
                    if url in antes or url in hechos:
                        continue
                    nombre = t if len(t) > 6 and not re.fullmatch(r"(descargar|ver|pdf|aqu[ií])", t, re.I) else \
                        re.sub(r"[_-]+", " ", url.rsplit("/", 1)[-1].rsplit(".", 1)[0])
                    c.setdefault("novedades", []).append({"fecha": hoy.isoformat(), "auto": True, "url": url,
                                                           "texto": f"Nuevo documento en «{v['nombre']}»: {nombre}"})
                    hechos.add(url)
            v["pdfs"] = sorted(docs)
            # Además, aviso si cambia el texto importante de la página (sin contar fechas, contadores o banners).
            lineas = [html.unescape(re.sub(r"\s+", " ", l)).strip() for l in re.sub(r"<[^>]+>", "\n", txt).split("\n")]
            clave = re.compile(r"bomber|admitid|exclu|examen|ejercicio|tribunal|calificaci|nota|listado|convocatoria|IC10|prueba", re.I)
            h = hashlib.sha256("\n".join([l for l in lineas if l and clave.search(l)]).encode()).hexdigest()[:16]
            if v.get("hash") and v["hash"] != h and not any(n.get("fecha") == hoy.isoformat() and n.get("url", "").endswith(".pdf") for n in c.get("novedades", [])):
                c.setdefault("novedades", []).append({"fecha": hoy.isoformat(), "auto": True, "url": v["url"],
                                                       "texto": f"Ha cambiado la página «{v['nombre']}»: revísala, puede haber listas, fechas o notas nuevas."})
            v["hash"] = h
            v["revisada"] = hoy.isoformat()

    # Ayuntamiento de Sevilla: cada documento nuevo de un proceso de bombero/a de acceso libre en la web de Recursos
    # Humanos de sevilla.org (bases, listas, fechas, notas...) entra en el radar con su enlace. La primera vez solo se apuntan.
    rrhh_antes = datos.get("sevilla_rrhh")
    rrhh, nuevos_rrhh = set(rrhh_antes or []), []
    try:
        pag = get(SEVILLA_RRHH, timeout=40)
        for href, texto in re.findall(r'<a[^>]+href="([^"]+)"[^>]*>(.*?)</a>', pag, re.S):
            url = urljoin(SEVILLA_RRHH, html.unescape(href)).split("/@@download")[0]
            if "acceso-libre/" not in url or not re.search(r"bomber", url, re.I) or re.search(r"promocion-interna|movilidad", url, re.I):
                continue
            t = html.unescape(re.sub(r"<[^>]+>|\s+", " ", texto)).strip()
            if url in rrhh:
                continue
            rrhh.add(url)
            if rrhh_antes is not None:
                carpeta = url.split("acceso-libre/")[1].split("/")[0].replace("-", " ")
                nuevos_rrhh.append({"fecha": hoy.isoformat(), "org": "Ayuntamiento de Sevilla", "titulo": f"{carpeta.capitalize()}: {re.sub(r'[.]pdf$', '', t, flags=re.I)}",
                                    "tipo": "Ayuntamiento", "url": url})
                print("  + sevilla.org", carpeta, "|", t[:80])
    except Exception as e:
        print("sevilla.org: error", e)
        FALLOS.append("Recursos Humanos del Ayuntamiento de Sevilla")

    # Radar del BOP de Sevilla (toda la provincia). La primera vez mira los últimos 60 días.
    sevilla = datos.get("sevilla", [])
    # Mientras no se haya podido leer nunca, se intentan los últimos 60 días.
    rehaciendo = datos.get("sevilla_v", 0) < 3
    if rehaciendo:
        sevilla = []  # se rehace con la lectura corregida
    dias_se = dias_bop if datos.get("sevilla_ok") and datos.get("sevilla_v", 0) >= 3 else [hoy - timedelta(days=i) for i in range(60)]
    if "--sevilla-dias" in sys.argv:
        dias_se = [hoy - timedelta(days=i) for i in range(int(sys.argv[sys.argv.index("--sevilla-dias") + 1]))]
    with ThreadPoolExecutor(6) as ex:
        list(ex.map(bop_sevilla_dia, dias_se))
    nuevos_se = radar_sevilla(dias_se, sevilla) + nuevos_rrhh
    for x in nuevos_se:
        print("  + BOP Sevilla", x["fecha"], x["org"], "|", x["titulo"][:90])
    leidos_se = sum(1 for f in dias_se if _BOPSE.get(f))
    # Días del BOP leídos bien (aunque no tuvieran anuncios) y los que no se han podido leer.
    for f, v in _BOPSE.items():
        if v is not None:
            bop_ok.add(f.isoformat())
    sin_leer = [f for f in dias_bop if hay_bop(f) and _BOPSE.get(f, "x") is None]
    for f in sin_leer:
        FALLOS.append(f"BOP de Sevilla del {f:%d/%m}")
    bop_ok = sorted(x for x in bop_ok if x >= (hoy - timedelta(days=30)).isoformat())
    print(f"BOP de Sevilla: {leidos_se} boletines leídos de {len(dias_se)} días, {len(nuevos_se)} anuncios de bomberos nuevos")
    # Sin repetidos (el mismo anuncio puede leerse con direcciones algo distintas): gana el que tiene organismo.
    unicos = {}
    for x in sorted(sevilla + nuevos_se, key=lambda x: bool(x.get("org")), reverse=True):
        unicos.setdefault(clave_anuncio(x), x)
    sevilla = sorted(unicos.values(), key=lambda x: x["fecha"], reverse=True)
    sevilla = [x for x in sevilla if x["fecha"] >= (hoy - timedelta(days=365)).isoformat()]

    # Limpieza: los revisados de más de 15 días ya no hacen falta; las de España, un año.
    limite = (hoy - timedelta(days=15)).isoformat()
    revisados = {k: v for k, v in revisados.items() if v >= limite}
    hace_un_ano = (hoy - timedelta(days=365)).isoformat()
    lista = sorted((c for c in espana.values() if (c["fecha"] or "") >= hace_un_ano), key=lambda c: c["fecha"] or "", reverse=True)
    # Avisos al móvil (app ntfy): todo lo nuevo de esta revisión. El tema va en la variable NTFY_TEMA del workflow.
    tema = os.environ.get("NTFY_TEMA")
    avisos = []
    for c in mias:
        for n in c.get("novedades", []):
            if n.get("url") not in hechos_antes:
                avisos.append((f"📢 {c['nombre'].split(' · ')[0]}", n["texto"], n.get("url")))
    for c in lista:
        if c["id"] not in espana_antes:
            estado = "plazo abierto hasta el " + c["fin"] if c.get("fin") and c["fin"] >= hoy.isoformat() else "bases publicadas" if c.get("fase") == "bases" else "plazo cerrado"
            avisos.append((f"🚒 {c['organismo']}", f"{c.get('plazas') or ''} plazas de bombero/a · {c.get('sistema')} · {estado}", c.get("url")))
    for x in ([] if rehaciendo else nuevos_se):
        avisos.append((f"📰 BOP de Sevilla · {x.get('org') or 'Sevilla'}", f"{x['tipo']}: {x['titulo']}", x["url"]))
    if tema and avisos and not primera_vez:
        for titulo, texto, url in avisos[:15]:
            try:
                cuerpo = json.dumps({"topic": tema, "title": titulo[:120], "message": texto[:900], "tags": ["fire_engine"],
                                     "click": url or "https://pokeplanificador.pages.dev"}).encode()
                req = urllib.request.Request("https://ntfy.sh/", data=cuerpo, method="POST", headers={"Content-Type": "application/json"})
                urllib.request.urlopen(req, timeout=20)
            except Exception as e:
                print("aviso no enviado:", e)
    print(f"{len(avisos)} novedades para avisar")
    MIAS.write_text(json.dumps(mias, ensure_ascii=False, indent=1) + "\n")
    SALIDA.write_text(json.dumps({
        "actualizado": datetime.now(timezone.utc).isoformat(timespec="minutes"),
        "fuente": "BOE, sección II.B (datos abiertos)",
        "mias": mias, "espana": lista, "boja_ultimo": boja_ultimo, "sevilla": sevilla,
        "sevilla_ok": bool(datos.get("sevilla_ok") or leidos_se), "sevilla_v": 3 if leidos_se else datos.get("sevilla_v", 0),
        "bop_ok": bop_ok, "fallos": sorted(set(FALLOS)), "tablones": tablones, "sevilla_rrhh": sorted(rrhh),
    }, ensure_ascii=False, indent=1) + "\n")
    REVISADOS.write_text(json.dumps(revisados, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
