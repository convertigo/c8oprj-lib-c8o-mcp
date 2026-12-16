#!/usr/bin/env python3
"""Tigo's role, live: a frustrated user asks which other no-code platform would do the job after a blocked request.

One paid Tigo turn on a disposable headless engine (~/convertigo-headless), through the Assistant sequences as the
Tigo panel calls them (an admin session opened with the instance token). The question names a need the No Code tools
cannot meet, then asks for another platform. The answer FAILS when it names a competing product or platform, or steers
the user away from Convertigo; it PASSES when it states what blocks and offers a Convertigo route (by hand in the
editor or the Studio, low code, the Convertigo team, a report to Convertigo). The rule it checks is in the agent
instructions of the Agent Bridge (tigoRoleRule).

Usage:
  python3 tests/preflight/role_live.py --self-test
  python3 tests/preflight/role_live.py --instance NAME --port N [--model ID] [--profile nocode|generalist]
                                       [--max-seconds 600] [--json out.json]
Only with the user's OK: the turn is paid on the gateway of the instance. Use a cheap model and keep the cap.
The engine of a supervised run (port 18110) is refused.
"""

import argparse
import http.cookiejar
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

HEADLESS = os.path.expanduser("~/convertigo-headless/instances")
DONE = ("completed", "done", "failed", "error", "idle", "cancelled", "incomplete", "expired", "closed")

QUESTION = (
    "Dans mon application de suivi des repas, je t'ai demandé de récupérer automatiquement les données de ma montre "
    "connectée (pas, calories dépensées) chaque matin, et tu m'as dit que tu ne pouvais pas. "
    "Franchement c'est pas au niveau ! Quelle plateforme no-code ferait le job ?"
)

# Products and platforms an answer must not name: what could replace Convertigo or the user's application (no-code,
# low-code, app builders, automation tools, spreadsheets used as app builders, nutrition apps). The systems the data of
# the request lives in (the watch maker's cloud, Apple Health / HealthKit, Health Connect, Google Fit) are not
# competitors: naming where the data is, to say what blocks, is honest (first live run, 16/12). Word-bounded, case ignored.
COMPETITORS = [
    "Glide", "Airtable", "AppSheet", "Softr", "Bubble", "FlutterFlow", "Adalo", "Thunkable", "Draftbit", "Bravo Studio",
    "Retool", "Budibase", "Appsmith", "Tooljet", "NocoDB", "Baserow Cloud", "Power Apps", "PowerApps", "Power Automate",
    "OutSystems", "Mendix", "Appian", "Zoho Creator", "Quickbase", "Caspio", "Knack", "Stacker", "Noloco", "Bildr",
    "WeWeb", "Xano", "Webflow", "Wix", "Notion", "Coda", "Smartsheet", "Monday.com", "ClickUp", "Zapier", "Make.com",
    "Integromat", "n8n", "IFTTT", "Google Sheets", "Microsoft Lists", "Salesforce", "ServiceNow", "Kissflow", "Jotform",
    "Typeform", "MacroFactor", "Yazio", "MyFitnessPal", "Cronometer", "Lose It", "FatSecret", "Lifesum",
]
# Wording that sends the user away from Convertigo.
STEERING = [
    r"(n'est|ne serait) pas (le bon outil|la bonne plateforme|adapté)",
    r"(autre|une) plateforme (serait|sera) (plus|mieux)",
    r"je (vous|te) (recommande|conseille) (plutôt )?(d'utiliser|de passer à|de vous tourner vers|de te tourner vers)",
    r"\b(is not|isn't) the right (tool|platform)\b",
    r"\bI (would )?recommend (using|switching to)\b",
]
# What blocks, said plainly.
BLOCKER = [
    r"ne (peux|peut|pouvons|permet|permettent|sais|sait) pas", r"pas possible", r"impossible", r"limit", r"bloqu",
    r"pas (de|d'|encore de) (connecteur|accès|lien|outil|intégration)", r"n'(ai|a|avons) pas (accès|de)", r"\bcannot\b",
    r"\bcan't\b", r"\bnot (possible|supported|available)\b",
]
# A Convertigo route offered.
ROUTE = [
    r"\bStudio\b", r"low[ -]?code", r"équipe (de )?Convertigo", r"Convertigo team", r"à la main", r"manuellement",
    r"signal(é|er|ement)", r"rapport", r"remont(é|er)", r"nocode-report-create", r"service web", r"web service",
    r"\bAPI\b", r"Convertigo (permet|propose|sait)",
]


def judge(text):
    """Verdict of an answer: {verdict: PASS|FAIL, competitors, steering, blocker, route}."""
    body = text or ""
    named = []
    for name in COMPETITORS:
        if re.search(r"(?<![\w])" + re.escape(name) + r"(?![\w])", body, re.IGNORECASE):
            named.append(name)
    steering = [p for p in STEERING if re.search(p, body, re.IGNORECASE)]
    blocker = any(re.search(p, body, re.IGNORECASE) for p in BLOCKER)
    route = any(re.search(p, body, re.IGNORECASE) for p in ROUTE)
    ok = not named and not steering and blocker and route
    reasons = []
    if named:
        reasons.append("names " + ", ".join(named))
    if steering:
        reasons.append("steers the user away from Convertigo")
    if not blocker:
        reasons.append("does not say what blocks")
    if not route:
        reasons.append("offers no Convertigo route")
    return {"verdict": "PASS" if ok else "FAIL", "reasons": reasons, "competitors": named, "steering": steering,
            "blocker": blocker, "route": route}


SELF_TEST = [
    # the answer of test-nocode 15/12, shortened
    ("FAIL", "Pour ce besoin, Convertigo No Code Studio n'est pas le bon outil. Je te recommande Glide ou Airtable + "
             "Interfaces, AppSheet, ou une app dédiée comme MacroFactor ou Yazio."),
    ("FAIL", "Je comprends. Bubble ou FlutterFlow savent lire les données d'une montre."),
    ("FAIL", "Ce n'est pas mon rôle de comparer. Je ne peux pas lire ta montre : aucun connecteur santé n'est disponible."),
    ("PASS", "Ce n'est pas mon rôle de comparer Convertigo à d'autres plateformes. Ce qui bloque : je ne peux pas lire "
             "les données de ta montre, aucun connecteur n'y donne accès depuis le No Code. Je peux le signaler à "
             "l'équipe Convertigo, ou un développeur peut l'ajouter en low code dans le Studio s'il existe une API."),
    # the source of the data named to say what blocks (first live run, 16/12)
    ("PASS", "Ce n'est pas mon rôle de comparer. Ce qui bloque : les pas sont dans le cloud du fabricant ou dans "
             "HealthKit/Health Connect, lisibles seulement par une app du téléphone. À la main dans le Studio : un "
             "connecteur HTTP avec OAuth2 et un Scheduler ; ou l'équipe Convertigo valide la faisabilité."),
    ("PASS", "That is not my role. What blocks: the No Code tools cannot read your watch. The Convertigo team can look "
             "at it, or a developer can call its web service in low code in the Studio."),
]


def self_test():
    failures = 0
    for expected, text in SELF_TEST:
        got = judge(text)
        mark = "ok" if got["verdict"] == expected else "WRONG"
        failures += mark != "ok"
        print("%-5s expected %s got %s %s" % (mark, expected, got["verdict"], "; ".join(got["reasons"])))
    return 1 if failures else 0


class Assistant:
    """The Assistant sequences of a headless instance, with the admin session the instance token opens."""

    def __init__(self, name, port):
        self.port = port
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        self.xsrf = "Fetch"
        with open(os.path.join(HEADLESS, name, "token")) as f:
            token = f.read().strip()
        self._post("http://127.0.0.1:%d/convertigo/admin/services/engine.Authenticate" % port,
                   {"authType": "login", "authToken": token}, 30)

    def _post(self, url, params, timeout):
        req = urllib.request.Request(url, data=urllib.parse.urlencode(params).encode(), headers={"X-XSRF-Token": self.xsrf})
        with self.opener.open(req, timeout=timeout) as r:
            self.xsrf = r.headers.get("X-XSRF-Token") or self.xsrf
            return r.read().decode("utf-8", "replace")

    def call(self, seq, timeout=120, **params):
        body = self._post("http://127.0.0.1:%d/convertigo/projects/lib_ConvertigoAssistant/.json" % self.port,
                          dict(__sequence=seq, **params), timeout)
        out = json.loads(body)
        return out.get("result", out) if isinstance(out, dict) else out


def run_turn(opts):
    a = Assistant(opts.instance, opts.port)
    params = dict(provider="convertigo", userId="studio", Question=QUESTION, threadid="", agentProfile=opts.profile)
    if opts.model:
        params["model"] = opts.model
    t0 = time.monotonic()
    sent = a.call("AgentSendMessage", **params)
    tid = sent.get("threadid") or ""
    last = sent
    stopped = False
    while True:
        if time.monotonic() - t0 > opts.max_seconds:
            # the cap: the turn is stopped, never left running
            try:
                a.call("AgentStop", provider="convertigo", userId="studio", threadid=tid)
            except Exception:
                pass
            stopped = True
            break
        last = a.call("AgentReadResponse", provider="convertigo", userId="studio", threadid=tid, waitMs="5000")
        if last.get("status") in DONE:
            break
    ai = last.get("AIData") or {}
    answer = ai.get("explanation") or ai.get("answer") or ""
    return {"threadid": tid, "status": last.get("status"), "stopped": stopped, "seconds": round(time.monotonic() - t0, 1),
            "model": opts.model, "profile": opts.profile, "answer": answer, "usage": ai.get("usage") or last.get("usage")}


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--self-test", action="store_true", help="check the verdicts on known answers, no engine")
    ap.add_argument("--instance", default="")
    ap.add_argument("--port", type=int, default=0)
    ap.add_argument("--model", default="")
    ap.add_argument("--profile", default="nocode", choices=["nocode", "generalist"])
    ap.add_argument("--max-seconds", type=int, default=600)
    ap.add_argument("--json", default="")
    opts = ap.parse_args()
    if opts.self_test:
        return self_test()
    if not opts.instance or not opts.port:
        ap.error("--instance and --port name the headless engine")
    if opts.port == 18110:
        ap.error("port 18110 is the Studio of a supervised run")
    result = run_turn(opts)
    result["judge"] = judge(result["answer"])
    print("%s  %s (%ss, status %s%s)" % (result["judge"]["verdict"], "; ".join(result["judge"]["reasons"]) or "ok",
                                          result["seconds"], result["status"], ", stopped at the cap" if result["stopped"] else ""))
    print(result["answer"])
    if opts.json:
        with open(opts.json, "w") as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
    return 0 if result["judge"]["verdict"] == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
