#!/usr/bin/env python3
import argparse
import json
import random
import re
import sys
import time
from datetime import date, timedelta
from pathlib import Path
from xml.sax.saxutils import escape

import requests

OLLAMA_URL = "http://localhost:11434"
MODEL = "gpt-oss:20b"
SEED = 42
CORPUS_VERSION = "v2"

POLICIES = [
    ("Customer Service Standards", "How employees treat customers: tone, response times, escalation, follow-up."),
    ("Customer Complaint Handling", "Receiving, logging, resolving and learning from customer complaints."),
    ("Employee Code of Conduct", "Professional behaviour, conflicts of interest, gifts, use of company property."),
    ("Anti-Harassment and Respectful Workplace Policy", "How employees treat each other, reporting channels, investigation, consequences."),
    ("Workplace Incident Reporting and Response", "What counts as a workplace incident, who to notify, documentation and review."),
    ("Health and Safety Policy", "Safe working practices, ergonomics, hazard reporting, first aid, responsibilities."),
    ("Fire and Emergency Evacuation Procedure", "Alarms, evacuation routes, assembly points, fire wardens, drills."),
    ("Remote Work Policy", "Eligibility, equipment, VPN and security expectations, availability, expenses for remote staff."),
    ("Acceptable Use of IT Resources", "Rules for company computers, email, internet and software."),
    ("Password and Access Management Policy", "Password rules, lockout, MFA, access requests, least privilege, access reviews."),
    ("Data Privacy and Confidentiality Policy", "Handling customer and employee personal data, sharing, breaches and notification."),
    ("Information Security Incident Response Plan", "Response to phishing, malware, lost devices and data leaks, with roles."),
    ("Bring Your Own Device (BYOD) Policy", "Requirements for personal phones and laptops that access company resources."),
    ("Leave and Attendance Policy", "Annual leave, sick leave, working hours, lateness, approvals."),
    ("Employee Onboarding and Offboarding Procedure", "Accounts, equipment and training on arrival; access removal and equipment return on exit."),
    ("Expense and Travel Policy", "What can be claimed, approval limits, receipts, allowances, booking rules."),
    ("Visitor and Physical Security Policy", "Visitor registration, badges, escorting, server room and after-hours access."),
    ("IT Helpdesk and Ticket Handling Procedure", "How tickets are raised, prioritised P1-P4, assigned, escalated and closed, with response and resolution targets."),
    ("Change Management Policy", "How system changes are requested, reviewed by the Change Advisory Board, scheduled and rolled back."),
    ("Backup and Disaster Recovery Policy", "What is backed up, frequency, retention, restore testing, RTO and RPO."),
    ("Clean Desk and Clear Screen Policy", "Securing papers and screens when away from the desk and at the end of the day."),
    ("Records Management and Retention Policy", "How long business records are kept and how they are archived and destroyed."),
    ("Vendor and Supplier Management Policy", "Selecting, onboarding, reviewing and offboarding suppliers, including security checks."),
    ("Procurement and Purchasing Procedure", "Purchase requests, quotes, approvals and purchase orders."),
    ("Software Licensing and Installation Policy", "Approved software, licence tracking, installation requests, prohibited software."),
    ("Email and Internal Communication Policy", "Email etiquette, distribution lists, retention, external communication rules."),
    ("Social Media Policy", "What employees may post about the company, official accounts, personal accounts."),
    ("Company Mobile Phone Policy", "Issue, acceptable use, lost phones, roaming and returning company phones."),
    ("Vehicle and Fleet Usage Policy", "Using delivery vans and pool vehicles, licences, fuel cards, accidents and fines."),
    ("Warehouse Safety and Forklift Operation Procedure", "Forklift certification, pedestrian zones, loading dock safety, protective equipment."),
    ("Shipment Damage and Claims Procedure", "Recording damaged or lost shipments, evidence, claim deadlines, customer communication."),
    ("Personal Data Request Procedure", "Handling access, correction and erasure requests from customers and employees."),
    ("Performance Review Procedure", "Review cycle, goal setting, ratings, calibration and appeals."),
    ("Training and Certification Policy", "Mandatory training, role certifications, tracking and renewal."),
    ("Overtime and Shift Scheduling Policy", "Shift patterns, overtime approval, rest periods, shift swaps."),
    ("Whistleblowing Policy", "How to raise concerns confidentially, protection from retaliation, investigation."),
    ("Business Continuity Plan", "Keeping critical logistics operations running during outages, roles, communication."),
    ("Patch and Vulnerability Management Policy", "Patching schedules, severity-based deadlines, exceptions, scanning."),
    ("IT Asset Management and Equipment Return Policy", "Asset tagging, inventory, loans, repairs, returns and disposal."),
    ("Printing and Confidential Document Disposal Policy", "Secure printing, shredding bins, disposal of confidential paper and media."),
]

MANUALS = [
    ("printer-mx420", "Network Printer User and Maintenance Manual", "a fictional multifunction laser printer, model PrintMaster MX-420", None),
    ("switch-4800", "Managed Network Switch Administration Guide", "a fictional 48-port managed gigabit switch, model NetCore SW-4800", None),
    ("router-r300", "Office Router Configuration Manual", "a fictional dual-WAN business router, model EdgeLink R-300", None),
    ("firewall-fw210", "Firewall Appliance Administration Guide", "a fictional next-generation firewall, model SecureGate FW-210", None),
    ("ap-60", "Wireless Access Point Deployment Guide", "a fictional Wi-Fi 6 access point, model AirWave AP-60", None),
    ("ups-1500r", "UPS Power Backup Unit Manual", "a fictional rack UPS, model VoltGuard UPS-1500R", None),
    ("phone-dp200", "VoIP Desk Phone User Guide", "a fictional IP desk phone, model CallPoint DP-200", None),
    ("laptop-l14", "Standard Employee Laptop Setup and Support Manual", "the standard business laptop, model WorkBook L-14", None),
    ("scanner-bs30", "Barcode Scanner User Guide", "a fictional handheld barcode scanner, model ScanPro BS-30", None),
    ("terminal-ht7", "Handheld Warehouse Terminal User Guide", "a fictional rugged handheld warehouse terminal, model TermX HT-7", None),
    ("label-lp8", "Shipping Label Printer Manual", "a fictional thermal shipping label printer, model LabelJet LP-8", None),
    ("display-cd55", "Meeting Room Display User Guide", "a fictional meeting room display with wireless screen sharing, model MeetView CD-55", None),
    ("dock-ds3", "Laptop Docking Station Guide", "a fictional USB-C docking station, model DockLink DS-3", None),
    ("printer-mx410", "Network Printer User and Maintenance Manual (MX-410)", "a fictional older multifunction laser printer, model PrintMaster MX-410", "printer-mx420"),
    ("switch-2400", "Managed Network Switch Administration Guide (SW-2400)", "a fictional 24-port managed gigabit switch, model NetCore SW-2400", "switch-4800"),
    ("router-r200", "Office Router Configuration Manual (R-200)", "a fictional single-WAN branch router, model EdgeLink R-200", "router-r300"),
    ("ap-50", "Wireless Access Point Deployment Guide (AP-50)", "a fictional Wi-Fi 5 access point, model AirWave AP-50", "ap-60"),
    ("ups-1000r", "UPS Power Backup Unit Manual (UPS-1000R)", "a fictional smaller rack UPS, model VoltGuard UPS-1000R", "ups-1500r"),
    ("phone-dp100", "VoIP Desk Phone User Guide (DP-100)", "a fictional basic IP desk phone, model CallPoint DP-100", "phone-dp200"),
    ("laptop-l13", "Previous Laptop Model Support Manual (L-13)", "the previous business laptop, model WorkBook L-13", "laptop-l14"),
]

TICKET_FILES = 8
INCIDENTS_PER_FILE = 15
INCIDENT_BATCH = 5

DEPARTMENTS = ["Finance", "Human Resources", "Sales", "Warehouse", "Reception", "Customer Support",
               "Management", "Marketing", "Legal", "Procurement", "Operations", "IT"]
ISSUE_AREAS = [
    "no network connection", "slow network", "Wi-Fi keeps dropping", "VPN will not connect",
    "printer jam or paper error", "printer offline", "scanner to email not working",
    "account locked out", "password reset", "shared drive access denied", "email not syncing",
    "laptop very slow", "laptop will not boot", "monitor shows no signal through the dock",
    "desk phone has no dial tone", "headset or webcam not detected", "software installation request",
    "application crashing", "badge reader not working", "phishing email reported", "lost or stolen device",
    "new employee setup", "leaver access removal", "server room temperature alarm", "UPS beeping",
    "meeting room display not sharing", "file restored from backup", "MFA code not accepted",
    "browser certificate warning", "disk space full", "barcode scanner not reading labels",
    "warehouse terminal will not sync", "label printer printing blank labels",
]

DRY = False
FACTS = {}
_session = requests.Session()


def check_ollama():
    try:
        tags = _session.get(f"{OLLAMA_URL}/api/tags", timeout=5).json()
    except Exception:
        sys.exit(f"Cannot reach Ollama at {OLLAMA_URL}. Is it running?")
    names = [m["name"] for m in tags.get("models", [])]
    if MODEL not in names and f"{MODEL}:latest" not in names:
        sys.exit(f"Model '{MODEL}' not found. Installed: {names}. Run: ollama pull {MODEL}")


def chat(prompt, system=None, schema=None, temperature=0.7, ctx=8192, retries=3):
    messages = ([{"role": "system", "content": system}] if system else []) + [{"role": "user", "content": prompt}]
    for attempt in range(retries):
        payload = {"model": MODEL, "messages": messages, "stream": False, "think": "low",
                   "options": {"temperature": temperature, "num_ctx": ctx}}
        if schema and attempt == 0:
            payload["format"] = schema
        try:
            r = _session.post(f"{OLLAMA_URL}/api/chat", json=payload, timeout=1200)
            r.raise_for_status()
            content = (r.json().get("message", {}).get("content") or "").strip()
            if content:
                return content
        except Exception as e:
            print(f"    ! Ollama call failed ({e}); retrying", file=sys.stderr)
        time.sleep(2)
    raise RuntimeError("Ollama returned nothing after several attempts")


def chat_json(prompt, schema, system=None, ctx=8192, temperature=0.4, retries=3):
    for _ in range(retries):
        raw = chat(prompt, system=system, schema=schema, ctx=ctx, temperature=temperature)
        m = re.search(r"\{.*\}", raw, re.S)
        if m:
            try:
                return json.loads(m.group(0))
            except json.JSONDecodeError:
                pass
        print("    ! Bad JSON from model, retrying", file=sys.stderr)
    raise RuntimeError("Model did not return valid JSON")


def list_schema(key, item):
    return {"type": "object", "properties": {key: {"type": "array", "items": item}}, "required": [key]}


STR_LIST = {"type": "string"}
QA_ITEM = {"type": "object", "properties": {"section": STR_LIST, "question": STR_LIST, "answer": STR_LIST,
                                            "quote": STR_LIST}, "required": ["section", "question", "answer", "quote"]}
INCIDENT_ITEM = {"type": "object", "properties": {
    "scenario": {"type": "integer"}, "title": STR_LIST, "reported": STR_LIST, "root_cause": STR_LIST,
    "resolution": STR_LIST, "new_report": STR_LIST},
    "required": ["scenario", "title", "reported", "root_cause", "resolution", "new_report"]}


def system_prompt():
    excluded = "; ".join(FACTS["excluded_topics"])
    return (
        f"You write internal documents for {FACTS['company']}, a fictional mid-sized logistics company with about 250 "
        "employees. Write clear, professional business English. Be concrete: specific rules, numbers, time limits, roles "
        "and step-by-step procedures. Output plain text only: no markdown headings, no bold, no tables. Separate paragraphs "
        "with a blank line. For lists start each line with '- ' or '1. '. Never include real people, real phone numbers, "
        "real email addresses or real IP addresses. Never write about these topics, not even in passing: "
        f"{excluded}."
    )


def registry_text(overrides=None):
    overrides = overrides or {}
    lines = []
    for f in FACTS["facts"]:
        text = f["fact"]
        if f["id"] in overrides:
            text = text.replace(f["value"], overrides[f["id"]])
        lines.append(f"- {text}")
    return "\n".join(lines)


ASCII_MAP = str.maketrans({"\u2010": "-", "\u2011": "-", "\u2012": "-", "\u2013": "-", "\u2014": "-",
                           "\u2212": "-", "\u2018": "'", "\u2019": "'", "\u201c": '"', "\u201d": '"',
                           "\u00a0": " ", "\u202f": " ", "\u2009": " ", "\u2026": "...", "\u2192": "->",
                           "\u2265": ">=", "\u2264": "<=", "\u2248": "~", "\u00d7": "x"})


def asciify(text):
    return (text or "").translate(ASCII_MAP)


def norm(text):
    text = asciify(text).lower()
    text = re.sub(r"^\s*(?:[-*\u2022]|\d+[.)])\s+", "", text, flags=re.M)
    return re.sub(r"\s+", " ", text).strip()


def clean_section(text, heading):
    text = asciify(text)
    text = re.sub(r"\*\*(.*?)\*\*", r"\1", text).replace("`", "")
    text = re.sub(r"^#+\s*", "", text, flags=re.M)
    lines = text.strip().splitlines()
    if lines and norm(lines[0]).rstrip(":") == norm(heading):
        lines = lines[1:]
    seen, kept = set(), []
    for line in lines:
        key = norm(line)
        if len(key) > 25 and key in seen:
            continue
        seen.add(key)
        kept.append(line)
    return "\n".join(kept).strip()


def make_factsheet(kind, title, brief, sibling_sheet, overrides):
    if DRY:
        return [f"{title} fact {i}" for i in range(1, 6)]
    if kind == "manual":
        ask = ("List 10 to 14 concrete facts this manual will state: key specifications, default settings, LED states, "
               "6 to 8 error codes as 'E## means X; fix by Y', and maintenance intervals. Invent fictional but plausible values.")
        if sibling_sheet:
            ask += ("\nA closely related model already has these facts. Your device is a DIFFERENT model: keep a similar "
                    "style but use different error code numbers, different values and different defaults:\n"
                    + "\n".join(f"- {s}" for s in sibling_sheet))
    else:
        ask = ("List 8 to 12 concrete rules, numbers, roles and deadlines this policy will state, beyond the company-wide "
               "facts. Only use a company-wide fact if this policy's own subject needs it; never pull in unrelated ones.")
    shared = "" if kind == "manual" else f"Company-wide facts:\n{registry_text(overrides)}\n\n"
    prompt = (f"Document: '{title}'. Subject: {brief}.\n{shared}{ask}\n"
              "Return only JSON: {\"facts\": [\"...\", \"...\"]}")
    data = chat_json(prompt, list_schema("facts", STR_LIST), system=system_prompt())
    return [str(f).strip() for f in data["facts"] if str(f).strip()][:16]


def make_outline(kind, title, brief, sections):
    if DRY:
        return ["Purpose", "Scope", "Rules", "Responsibilities"][:sections]
    hint = ("Typical sections: Purpose, Scope, Definitions, Policy Statement, Responsibilities, Procedures, Exceptions, "
            "Violations and Consequences." if kind == "policy" else
            "Typical sections: Product Overview, Technical Specifications, Installation and First Setup, Configuration, "
            "Daily Operation, Routine Maintenance, Troubleshooting, Safety Notes.")
    prompt = (f"Document: '{title}'. Subject: {brief}.\n{hint}\nReturn JSON {{\"sections\": [...]}} with exactly "
              f"{sections} section headings, no numbering, adapted to the topic. Return only JSON.")
    data = chat_json(prompt, list_schema("sections", STR_LIST), system=system_prompt())
    out = [re.sub(r"^\d+[.)]\s*", "", s).strip() for s in data["sections"] if str(s).strip()]
    return out[:sections]


def write_section(kind, title, brief, outline, heading, sheet, overrides, owned):
    if DRY:
        own = " ".join(f["fact"] for f in owned) if heading == outline[0] else ""
        return (f"This section explains {heading.lower()} for the {title}. {own} "
                "Employees follow these rules every working day.\n\n- First rule\n- Second rule")
    other = ", ".join(h for h in outline if h != heading)
    extra = (" Use the error codes, LED states and values from the fact sheet exactly. In troubleshooting, give symptom, "
             "cause and fix for each problem." if kind == "manual" else "")
    must = ""
    if owned:
        must = ("\nThis document is the official source for these company-wide facts. State each one that fits this "
                "section in a full sentence, with the exact value:\n" + "\n".join(f"- {f['fact']}" for f in owned))
    shared = ("" if kind == "manual" else
              "Company-wide facts, for reference only. Mention one only if this document's own subject needs it, and then "
              f"with its exact value. Never add unrelated ones:\n{registry_text(overrides)}\n")
    prompt = (f"Document: '{title}'. Subject: {brief}.\nOutline: {', '.join(outline)}.\n{shared}"
              "Fact sheet for this document (use these exact values):\n" + "\n".join(f"- {s}" for s in sheet) + must +
              f"\n\nWrite ONLY the body of the section '{heading}'. Do not repeat the heading and do not write the other "
              f"sections ({other}). About 180 to 300 words, short paragraphs and lists where useful.{extra}")
    text = clean_section(chat(prompt, system=system_prompt(), temperature=0.6), heading)
    if len(text.split()) > 700:
        print("    ! section too long, probably looping; retrying once", file=sys.stderr)
        text = clean_section(chat(prompt, system=system_prompt(), temperature=0.8), heading)
    return text


def make_questions(kind, title, sections, device):
    if DRY:
        return [{"section": h, "question": f"What does {title} say about {h.lower()}?", "answer": "See the section.",
                 "quote": re.split(r"(?<=[.!?])\s", t.strip())[0]} for h, t in sections.items()]
    body = "\n\n".join(f"SECTION: {h}\n{t}" for h, t in sections.items())
    device_rule = f" Every question must name the device model ({device})." if device else ""
    prompt = (
        f"Below is the document '{title}'. For EACH section write 1 or 2 questions an employee might really ask, that the "
        "section answers.\nRules:\n"
        "- Ask in everyday words, the way an employee would type into a help chat. Do not copy the document's phrasing, "
        "except names, numbers and codes.\n"
        "- The answer must be short (at most 15 words) and fully supported by one sentence of that section.\n"
        "- 'quote' is that one sentence, copied character for character from the section.\n"
        "- 'section' is the section name exactly as written after 'SECTION:'.\n"
        f"- Prefer questions about specific numbers, deadlines, codes, steps and responsibilities.{device_rule}\n\n"
        f"{body}\n\nReturn only JSON: {{\"questions\": [{{\"section\": \"...\", \"question\": \"...\", \"answer\": \"...\", "
        "\"quote\": \"...\"}]}")
    data = chat_json(prompt, list_schema("questions", QA_ITEM), ctx=16384, temperature=0.3)
    return data.get("questions", [])


def valid_questions(items, sections, device=None):
    keep, seen, dropped = [], set(), 0
    model_code = norm(device.split()[-1]) if device else None
    normalized = {h: norm(t) for h, t in sections.items()}
    for q in items:
        section = str(q.get("section", "")).strip()
        quote = str(q.get("quote", "")).strip()
        question = asciify(str(q.get("question", ""))).strip()
        answer = asciify(str(q.get("answer", ""))).strip()
        quote = asciify(quote)
        key = norm(question)
        if (section in normalized and quote and question and answer and key not in seen
                and len(norm(quote)) >= 20 and norm(quote) in normalized[section]
                and (not model_code or model_code in norm(question))):
            seen.add(key)
            keep.append({"section": section, "question": question, "answer": answer, "quote": quote})
        else:
            dropped += 1
    return keep, dropped


def doc_markdown(meta, sections):
    head = [f"# {meta['title']}", ""] + [f"- {k}: {v}" for k, v in meta["fields"]] + [""]
    body = []
    for n, (h, t) in enumerate(sections.items(), 1):
        body += [f"## {n}. {h}", "", t, ""]
    return "\n".join(head + body).strip() + "\n"


def write_pdf(path, markdown, footer):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import letter
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import inch
    from reportlab.platypus import ListFlowable, ListItem, Paragraph, SimpleDocTemplate

    base = getSampleStyleSheet()
    title = ParagraphStyle("T", parent=base["Title"], fontSize=20, leading=24, spaceAfter=10)
    h1 = ParagraphStyle("H1", parent=base["Heading1"], fontSize=14, leading=18, spaceBefore=12, spaceAfter=6)
    h2 = ParagraphStyle("H2", parent=base["Heading2"], fontSize=12, leading=15, spaceBefore=10, spaceAfter=4)
    body = ParagraphStyle("B", parent=base["BodyText"], fontSize=10.5, leading=14.5, spaceAfter=6)

    def safe(s):
        return escape(s.encode("cp1252", "ignore").decode("cp1252"))

    story, para, items, kind = [], [], [], None

    def flush():
        nonlocal kind
        if para:
            story.append(Paragraph(safe(" ".join(para)), body))
            para.clear()
        if items:
            story.append(ListFlowable([ListItem(Paragraph(safe(i), body), leftIndent=16) for i in items],
                                      bulletType="1" if kind == "num" else "bullet",
                                      start=None if kind == "num" else "-", leftIndent=16))
            items.clear()
        kind = None

    for line in markdown.splitlines():
        s = line.strip()
        if not s:
            flush()
            continue
        heading = re.match(r"^(#{1,3})\s+(.*)", s)
        if heading:
            flush()
            style = {1: title, 2: h1, 3: h2}[len(heading.group(1))]
            story.append(Paragraph(safe(heading.group(2)), style))
            continue
        m = re.match(r"^([-*]|\d+[.)])\s+(.*)", s)
        if m:
            if para:
                story.append(Paragraph(safe(" ".join(para)), body))
                para.clear()
            k = "num" if m.group(1)[0].isdigit() else "bul"
            if kind and kind != k:
                flush()
            kind = k
            items.append(m.group(2))
        else:
            if items:
                flush()
            para.append(s)
    flush()

    def page(canvas, doc):
        canvas.saveState()
        canvas.setFont("Helvetica", 8)
        canvas.setFillColor(colors.grey)
        canvas.drawString(0.8 * inch, 0.5 * inch, footer.encode("cp1252", "ignore").decode("cp1252"))
        canvas.drawRightString(letter[0] - 0.8 * inch, 0.5 * inch, f"Page {doc.page}")
        canvas.drawString(0.8 * inch, letter[1] - 0.5 * inch, "INTERNAL USE ONLY - FICTIONAL DATA FOR TESTING")
        canvas.restoreState()

    SimpleDocTemplate(str(path), pagesize=letter, leftMargin=0.8 * inch, rightMargin=0.8 * inch,
                      topMargin=0.8 * inch, bottomMargin=0.8 * inch).build(story, onFirstPage=page, onLaterPages=page)


def slug(s):
    return re.sub(r"[^a-z0-9]+", "_", s.lower()).strip("_")


def random_date(rng, start, end):
    return start + timedelta(days=rng.randint(0, (end - start).days))


class Builder:
    def __init__(self, out, rng):
        self.corpus = out / "corpus"
        self.evals = out / "answer_key"
        self.parts = self.evals / "parts"
        for d in (self.corpus, self.parts):
            d.mkdir(parents=True, exist_ok=True)
        self.rng = rng

    def part_path(self, doc_id):
        return self.parts / f"{doc_id}.json"

    def load_part(self, doc_id):
        p = self.part_path(doc_id)
        return json.loads(p.read_text()) if p.exists() else None

    def save(self, doc_id, part, markdown, fmt, footer):
        name = f"{doc_id}_{slug(part['doc']['title'])}"
        if fmt == "pdf":
            write_pdf(self.corpus / f"{name}.pdf", markdown, footer)
        else:
            (self.corpus / f"{name}.md").write_text(markdown, encoding="utf-8")
        part["doc"]["file"] = f"{name}.{fmt}"
        part["doc"]["format"] = fmt
        self.part_path(doc_id).write_text(json.dumps(part, indent=2), encoding="utf-8")

    def text_doc(self, doc_id, kind, title, brief, owner, fmt, sections_count, status="Current", overrides=None,
                 sibling=None, group=None, device=None, supersedes=None):
        if self.load_part(doc_id):
            print(f"  skip (done): {doc_id}")
            return
        print(f"  {doc_id}: {title}")
        overrides = overrides or {}
        owned = [] if status != "Current" else [f for f in FACTS["facts"] if f["owner"] == title]
        if status != "Current":
            owned = [dict(f, fact=f["fact"].replace(f["value"], f["old"])) for f in FACTS["facts"]
                     if f["owner"] == supersedes and f.get("old")]
        sibling_sheet = (self.load_part(sibling) or {}).get("facts") if sibling else None
        sheet = make_factsheet(kind, title, brief, sibling_sheet, overrides)
        outline = make_outline(kind, title, brief, sections_count)
        sections = {}
        for n, heading in enumerate(outline, 1):
            print(f"    section {n}/{len(outline)}: {heading}")
            sections[heading] = write_section(kind, title, brief, outline, heading, sheet, overrides, owned)
        questions, dropped = ([], 0)
        if status == "Current":
            print("    questions")
            questions, dropped = valid_questions(make_questions(kind, title, sections, device), sections, device)
            print(f"    kept {len(questions)} questions, dropped {dropped}")
        effective = (random_date(self.rng, date(2023, 1, 1), date(2024, 6, 30)) if status != "Current"
                     else random_date(self.rng, date(2025, 1, 1), date(2026, 9, 30)))
        version = "1.0" if status != "Current" else ("2.0" if any(f.get("old") for f in owned) else f"1.{self.rng.randint(1, 4)}")
        fields = [("Document ID", doc_id), ("Version", version), ("Status", status),
                  ("Effective date", effective.isoformat()), ("Owner", owner), ("Classification", "Internal")]
        meta = {"title": title, "fields": fields}
        part = {"doc": {"id": doc_id, "title": title, "kind": kind, "status": status, "version": version,
                        "lookalike_group": group, "supersedes_title": supersedes},
                "facts": sheet, "sections": sections, "questions": questions, "dropped_questions": dropped}
        self.save(doc_id, part, doc_markdown(meta, sections), fmt, f"{FACTS['company']} | {doc_id} | {title}")

    def ticket_doc(self, vol):
        doc_id = f"TKT-LOG-{vol:02d}"
        title = f"IT Helpdesk Resolved Incidents - Volume {vol}"
        if self.load_part(doc_id):
            print(f"  skip (done): {doc_id}")
            return
        print(f"  {doc_id}: {title}")
        start = date(2025, 1, 1) + timedelta(days=(vol - 1) * 75)
        end = start + timedelta(days=74)
        devices = ", ".join(d[2].split("model ")[-1] for d in MANUALS)
        incidents, seen, guard = [], set(), 0
        while len(incidents) < INCIDENTS_PER_FILE and guard < INCIDENTS_PER_FILE:
            guard += 1
            k = min(INCIDENT_BATCH, INCIDENTS_PER_FILE - len(incidents))
            combos = [(self.rng.choice(DEPARTMENTS), self.rng.choice(ISSUE_AREAS)) for _ in range(k)]
            if DRY:
                batch = [{"scenario": i + 1, "title": f"{a} in {d}", "reported": f"An employee in {d} reported: {a}.",
                          "root_cause": "A cable was loose.", "resolution": f"The technician reseated the cable for {a}.",
                          "new_report": f"Hi, I think I have a problem with {a}."} for i, (d, a) in enumerate(combos)]
            else:
                scen = "\n".join(f"{i + 1}. Department: {d}; Issue area: {a}" for i, (d, a) in enumerate(combos))
                prompt = (
                    f"Write {k} resolved IT incidents for the helpdesk archive of {FACTS['company']}, one per scenario:\n"
                    f"{scen}\n\nCompany devices you may mention where relevant: {devices}.\n"
                    f"Company-wide facts (use exact values if relevant):\n{registry_text()}\n\n"
                    "For each incident give: 'title' (max 8 words), 'reported' (1-2 sentences: what the user reported), "
                    "'root_cause' (1 sentence: the real cause, vary them, some simple some tricky), 'resolution' "
                    "(1-2 sentences: what fixed it), and 'new_report' (how a DIFFERENT employee might describe a similar "
                    "problem in a help chat today: everyday words, different wording, no root cause, 1-2 sentences).\n"
                    "No personal names, emails, phone numbers, IP or MAC addresses, serial numbers.\n"
                    "Return only JSON: {\"incidents\": [{\"scenario\": 1, \"title\": \"...\", \"reported\": \"...\", "
                    "\"root_cause\": \"...\", \"resolution\": \"...\", \"new_report\": \"...\"}]}")
                try:
                    batch = chat_json(prompt, list_schema("incidents", INCIDENT_ITEM)).get("incidents", [])
                except RuntimeError:
                    continue
            for item in batch:
                idx = int(item.get("scenario", 0) or 0) - 1
                fields = {f: " ".join(asciify(str(item.get(f, ""))).split()) for f in
                          ("title", "reported", "root_cause", "resolution", "new_report")}
                key = norm(fields["resolution"])[:60]
                if 0 <= idx < len(combos) and all(len(v) > 8 for v in fields.values()) and key not in seen:
                    seen.add(key)
                    incidents.append(dict(fields, department=combos[idx][0], area=combos[idx][1]))
            print(f"    incidents: {len(incidents)}/{INCIDENTS_PER_FILE}")
        incidents = incidents[:INCIDENTS_PER_FILE]
        base = 10000 + (vol - 1) * 100
        lines = [f"# {title}", "", f"- Document ID: {doc_id}", f"- Period: {start.isoformat()} to {end.isoformat()}",
                 f"- Incidents: {len(incidents)}", "- Owner: IT Service Desk", "- Classification: Internal", "",
                 "Each incident below is a resolved helpdesk ticket with what was reported, the root cause and the fix.",
                 ""]
        dated = sorted(((random_date(self.rng, start, end), inc) for inc in incidents), key=lambda x: x[0])
        for i, (day, inc) in enumerate(((d, x) for d, x in dated), 1):
            tid = f"TKT-{base + i}"
            inc["ticket"] = tid
            prio = self.rng.choices(["P1", "P2", "P3", "P4"], weights=[1, 3, 5, 3])[0]
            lines += [f"## {tid}: {inc['title']}", "", f"- Date: {day.isoformat()}", f"- Department: {inc['department']}",
                      f"- Priority: {prio}", "- Status: Resolved", "", f"Reported: {inc['reported']}", "",
                      f"Root cause: {inc['root_cause']}", "", f"Resolution: {inc['resolution']}", ""]
        part = {"doc": {"id": doc_id, "title": title, "kind": "incidents", "status": "Current"},
                "incidents": [x for _, x in dated]}
        self.save(doc_id, part, "\n".join(lines).strip() + "\n", "md", f"{FACTS['company']} | {doc_id}")


def assemble(builder):
    parts = {p.stem: json.loads(p.read_text()) for p in sorted(builder.parts.glob("*.json"))}
    by_title = {p["doc"]["title"]: p for p in parts.values() if p["doc"]["status"] == "Current"}
    superseded = {p["doc"]["supersedes_title"]: p for p in parts.values() if p["doc"]["status"] != "Current"}
    golden, report = [], {"registry_unverified": [], "version_unverified": []}

    def text_of(part):
        return norm(" ".join(part.get("sections", {}).values()))

    for doc_id, part in parts.items():
        doc = part["doc"]
        if doc["kind"] == "incidents":
            for inc in part["incidents"]:
                golden.append({"id": f"INC-{inc['ticket']}", "type": "incident", "question": inc["new_report"],
                               "answer": inc["resolution"], "expected_doc": doc_id, "expected_section": inc["ticket"],
                               "quote": f"Resolution: {inc['resolution']}", "tags": [inc["area"]]})
            continue
        for n, q in enumerate(part.get("questions", []), 1):
            tags = ["lookalike"] if doc.get("lookalike_group") else []
            golden.append({"id": f"{doc_id}-Q{n:02d}", "type": doc["kind"], "question": q["question"],
                           "answer": q["answer"], "expected_doc": doc_id, "expected_section": q["section"],
                           "quote": q["quote"], "tags": tags})

    for f in FACTS["facts"]:
        owner = by_title.get(f["owner"])
        if not owner or norm(f["value"]) not in text_of(owner):
            report["registry_unverified"].append(f["id"])
            continue
        golden.append({"id": f"REG-{f['id']}", "type": "registry", "question": f["question"], "answer": f["value"],
                       "expected_doc": owner["doc"]["id"], "expected_section": None, "quote": f["fact"], "tags": []})
        old = superseded.get(f["owner"])
        if f.get("old") and old:
            if norm(f["old"]) in text_of(old):
                golden.append({"id": f"VER-{f['id']}", "type": "version_conflict", "question": f["question"],
                               "answer": f["value"], "expected_doc": owner["doc"]["id"], "expected_section": None,
                               "quote": f["fact"], "distractor_doc": old["doc"]["id"], "wrong_answer": f["old"],
                               "tags": ["version_conflict"]})
            else:
                report["version_unverified"].append(f["id"])

    for n, q in enumerate(FACTS["unanswerable"], 1):
        golden.append({"id": f"UNA-{n:02d}", "type": "unanswerable", "question": q, "answer": None,
                       "expected_doc": None, "expected_section": None, "quote": None, "tags": ["unanswerable"]})

    with (builder.evals / "golden.jsonl").open("w", encoding="utf-8") as fh:
        for g in golden:
            fh.write(json.dumps(g, ensure_ascii=False) + "\n")
    manifest = {"corpus_version": CORPUS_VERSION, "model": MODEL, "seed": SEED, "dry_run": DRY,
                "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
                "documents": [p["doc"] for p in parts.values()],
                "golden_counts": {t: sum(1 for g in golden if g["type"] == t) for t in sorted({g["type"] for g in golden})},
                "dropped_questions": sum(p.get("dropped_questions", 0) for p in parts.values()),
                "checks": report}
    (builder.evals / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    (builder.evals / "company_facts.json").write_text(json.dumps(FACTS, indent=2), encoding="utf-8")
    return manifest


def main():
    global DRY, MODEL, FACTS
    ap = argparse.ArgumentParser(description="Synthetic company knowledge corpus with an eval answer key (corpus v2).")
    ap.add_argument("--out", default="generated", help="output folder: corpus/ is uploaded, answer_key/ is never uploaded")
    ap.add_argument("--facts", default=str(Path(__file__).with_name("company_facts.json")))
    ap.add_argument("--model", default=MODEL)
    ap.add_argument("--only", choices=["policies", "superseded", "manuals", "tickets"])
    ap.add_argument("--limit", type=int, help="stop after N new documents")
    ap.add_argument("--dry-run", action="store_true", help="no model calls, placeholder text")
    ap.add_argument("--assemble", action="store_true", help="only rebuild golden.jsonl and manifest.json from parts")
    args = ap.parse_args()

    DRY, MODEL = args.dry_run, args.model
    FACTS = json.loads(Path(args.facts).read_text(encoding="utf-8"))
    builder = Builder(Path(args.out), random.Random(SEED))
    if args.assemble:
        print(json.dumps(assemble(builder)["golden_counts"], indent=2))
        return
    if not DRY:
        check_ollama()

    jobs = []
    if args.only in (None, "manuals"):
        for i, (key, title, brief, sibling) in enumerate(MANUALS, 1):
            group = key.split("-")[0] if sibling or any(m[3] == key for m in MANUALS) else None
            fmt = "pdf" if i <= 4 else "md"
            sib_id = f"MAN-{[m[0] for m in MANUALS].index(sibling) + 1:03d}" if sibling else None
            device = brief.split("model ")[-1]
            jobs.append(lambda i=i, t=title, b=brief, f=fmt, s=sib_id, g=group, d=device: builder.text_doc(
                f"MAN-{i:03d}", "manual", t, b, "IT Department", f, 7, sibling=s, group=g, device=d))
    owners = ["Human Resources", "IT Department", "Operations", "Finance", "Customer Support", "Facilities and Safety"]
    if args.only in (None, "policies"):
        for i, (title, brief) in enumerate(POLICIES, 1):
            fmt = "pdf" if i % 4 == 1 else "md"
            jobs.append(lambda i=i, t=title, b=brief, f=fmt: builder.text_doc(
                f"POL-{i:03d}", "policy", t, b, builder.rng.choice(owners), f, 6))
    if args.only in (None, "superseded"):
        titles = [t for t, _ in POLICIES]
        for title in dict.fromkeys(f["owner"] for f in FACTS["facts"] if f.get("old")):
            if title not in titles:
                continue
            i = titles.index(title) + 1
            brief = POLICIES[i - 1][1]
            overrides = {f["id"]: f["old"] for f in FACTS["facts"] if f["owner"] == title and f.get("old")}
            jobs.append(lambda i=i, t=title, b=brief, o=overrides: builder.text_doc(
                f"POL-{i:03d}-V1", "policy", f"{t} (Version 1.0, superseded)", b, "Archive", "md", 4,
                status=f"Superseded by POL-{i:03d} version 2.0", overrides=o, supersedes=t))
    if args.only in (None, "tickets"):
        for v in range(1, TICKET_FILES + 1):
            jobs.append(lambda v=v: builder.ticket_doc(v))

    t0, done = time.time(), 0
    for job in jobs:
        if args.limit and done >= args.limit:
            break
        before = len(list(builder.parts.glob("*.json")))
        job()
        if len(list(builder.parts.glob("*.json"))) > before:
            done += 1
    manifest = assemble(builder)
    print(f"\nDone: {done} new documents ({(time.time() - t0) / 60:.1f} min)")
    print(f"Answer key: {json.dumps(manifest['golden_counts'])}")
    if manifest["checks"]["registry_unverified"] or manifest["checks"]["version_unverified"]:
        print(f"Unverified facts (left out of the answer key): {json.dumps(manifest['checks'])}")


if __name__ == "__main__":
    main()
