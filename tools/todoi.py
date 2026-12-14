#!/usr/bin/env python3
"""todoi: deja una tarea en el buzón de ToDoi desde la terminal.

Uso:
  todoi "Revisar cambios de U1T1L1"
  todoi "Llamar al banco" -g Casa -u alta -d mañana
  todoi "Entregar informe" -g Trabajo -p "2026-12-20 18:00"
  todoi --configurar          pega lo que copia "Copiar llave del buzón" (dos líneas)

Opciones:
  -g, --grupo     nombre del grupo (si no existe, la app lo crea; sin grupo va al último usado)
  -u, --urgencia  alta | media | baja
  -d, --dia       día programado: AAAA-MM-DD, hoy, mañana o un día de la semana (lunes…domingo)
  -p, --plazo     fecha límite: AAAA-MM-DD [HH:MM] (sin hora, a las 18:00)

La configuración vive en ~/.config/todoi/buzon: la primera línea es el origen de
la app y la segunda la llave del buzón. También se pueden usar las variables
TODOI_URL y TODOI_LLAVE. La llave solo permite agregar tareas.
"""

import argparse
import datetime as dt
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

CONF = Path.home() / ".config" / "todoi" / "buzon"
DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
SIN_TILDE = {"miercoles": "miércoles", "sabado": "sábado", "manana": "mañana"}


def leer_config():
    url, llave = os.environ.get("TODOI_URL"), os.environ.get("TODOI_LLAVE")
    if not (url and llave) and CONF.exists():
        lineas = [l.strip() for l in CONF.read_text(encoding="utf-8").splitlines() if l.strip()]
        if len(lineas) >= 2:
            url, llave = url or lineas[0], llave or lineas[1]
    if not (url and llave):
        sys.exit("Falta configurar el buzón: corre `todoi --configurar` y pega lo que copia la app.")
    return url.rstrip("/"), llave.strip().lower()


def configurar():
    print("Pega las dos líneas que copia «Copiar llave del buzón» y presiona Enter dos veces:")
    lineas = []
    for l in sys.stdin:
        l = l.strip()
        if not l and lineas:
            break
        if l:
            lineas.append(l)
        if len(lineas) == 2:
            break
    if len(lineas) != 2 or not lineas[0].startswith("http") or not re.fullmatch(r"[a-fA-F0-9]{64}", lineas[1]):
        sys.exit("No reconocí el formato: primera línea el origen (https://…), segunda la llave de 64 caracteres.")
    CONF.parent.mkdir(parents=True, exist_ok=True)
    CONF.write_text(lineas[0] + "\n" + lineas[1].lower() + "\n", encoding="utf-8")
    CONF.chmod(0o600)
    print(f"Listo, guardado en {CONF}.")


def parse_dia(txt):
    t = SIN_TILDE.get(txt.strip().lower(), txt.strip().lower())
    hoy = dt.date.today()
    if t == "hoy":
        return hoy.isoformat()
    if t == "mañana":
        return (hoy + dt.timedelta(days=1)).isoformat()
    if t in DIAS:
        delta = (DIAS.index(t) - hoy.weekday()) % 7 or 7
        return (hoy + dt.timedelta(days=delta)).isoformat()
    try:
        return dt.date.fromisoformat(t).isoformat()
    except ValueError:
        sys.exit(f"Día no reconocido: {txt}")


def parse_plazo(txt):
    t = txt.strip()
    try:
        d = dt.datetime.fromisoformat(t) if (" " in t or "T" in t) else dt.datetime.fromisoformat(t + " 18:00")
    except ValueError:
        sys.exit(f"Plazo no reconocido: {txt} (usa AAAA-MM-DD o AAAA-MM-DD HH:MM)")
    if d.tzinfo is None:
        d = d.astimezone()  # hora local de este equipo
    return d.isoformat()


def main():
    ap = argparse.ArgumentParser(prog="todoi", description="Agrega una tarea a ToDoi por el buzón.")
    ap.add_argument("titulo", nargs="*", help="texto de la tarea")
    ap.add_argument("-g", "--grupo")
    ap.add_argument("-u", "--urgencia", choices=["alta", "media", "baja"])
    ap.add_argument("-d", "--dia")
    ap.add_argument("-p", "--plazo")
    ap.add_argument("--configurar", action="store_true", help="guardar el origen y la llave del buzón")
    a = ap.parse_args()

    if a.configurar:
        return configurar()
    titulo = " ".join(a.titulo).strip()
    if not titulo:
        ap.error("falta el texto de la tarea")

    tarea = {"titulo": titulo}
    if a.grupo:
        tarea["grupo"] = a.grupo
    if a.urgencia:
        tarea["urgencia"] = a.urgencia
    if a.dia:
        tarea["dia"] = parse_dia(a.dia)
    if a.plazo:
        tarea["plazo"] = parse_plazo(a.plazo)

    url, llave = leer_config()
    req = urllib.request.Request(
        url + "/api/inbox/add",
        data=json.dumps(tarea).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + llave, "User-Agent": "todoi-cli"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            json.load(r)
    except urllib.error.HTTPError as e:
        try:
            msg = json.load(e).get("error", "")
        except Exception:
            msg = ""
        sys.exit(f"No se pudo agregar ({e.code}). {msg}")
    except urllib.error.URLError as e:
        sys.exit(f"Sin conexión con {url}: {e.reason}")
    extra = ", ".join(f"{k}: {v}" for k, v in tarea.items() if k != "titulo")
    print(f"✓ En el buzón: {titulo}" + (f" ({extra})" if extra else ""))


if __name__ == "__main__":
    main()
