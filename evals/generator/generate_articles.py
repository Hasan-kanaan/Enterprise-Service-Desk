#!/usr/bin/env python3
import argparse
import json
import re
import sys
import time
from pathlib import Path

import generate_corpus as gc

ARTICLES = [
    ("Reset your password", ["Password and Access Management Policy"]),
    ("Unlock your account after too many wrong passwords", ["Password and Access Management Policy"]),
    ("Set up the SecureKey app for two-step sign-in", ["Password and Access Management Policy"]),
    ("Ask for access to a shared drive", ["Password and Access Management Policy"]),
    ("Connect to the VPN when working from home", ["Remote Work Policy", "Standard Employee Laptop Setup and Support Manual"]),
    ("Working from home: what you need to know", ["Remote Work Policy"]),
    ("Report a phishing email", ["Information Security Incident Response Plan"]),
    ("Your laptop was lost or stolen: what to do", ["Information Security Incident Response Plan", "IT Asset Management and Equipment Return Policy"]),
    ("You lost your company phone", ["Company Mobile Phone Policy", "Information Security Incident Response Plan"]),
    ("Use your own phone for work email", ["Bring Your Own Device (BYOD) Policy"]),
    ("Raise an IT request and what the priorities mean", ["IT Helpdesk and Ticket Handling Procedure"]),
    ("Request new software", ["Software Licensing and Installation Policy"]),
    ("Install updates and restart for patches", ["Patch and Vulnerability Management Policy", "Standard Employee Laptop Setup and Support Manual"]),
    ("Your browser shows a certificate warning", ["Acceptable Use of IT Resources", "Standard Employee Laptop Setup and Support Manual"]),
    ("Your laptop is running slowly", ["Standard Employee Laptop Setup and Support Manual"]),
    ("Your laptop will not start", ["Standard Employee Laptop Setup and Support Manual"]),
    ("Your screen shows no signal through the docking station", ["Laptop Docking Station Guide"]),
    ("Your headset or webcam is not detected", ["Laptop Docking Station Guide", "Standard Employee Laptop Setup and Support Manual"]),
    ("Restore a deleted file", ["Backup and Disaster Recovery Policy"]),
    ("Clear a paper jam on the PrintMaster MX-420", ["Network Printer User and Maintenance Manual"]),
    ("The office printer shows as offline", ["Network Printer User and Maintenance Manual"]),
    ("Scan a document to your email", ["Network Printer User and Maintenance Manual"]),
    ("Your desk phone has no dial tone", ["VoIP Desk Phone User Guide"]),
    ("Share your screen in a meeting room", ["Meeting Room Display User Guide"]),
    ("Wi-Fi keeps dropping in the office", ["Wireless Access Point Deployment Guide"]),
    ("The barcode scanner will not read labels", ["Barcode Scanner User Guide"]),
    ("The warehouse terminal will not sync", ["Handheld Warehouse Terminal User Guide"]),
    ("The label printer prints blank labels", ["Shipping Label Printer Manual"]),
    ("Book annual leave", ["Leave and Attendance Policy"]),
    ("Call in sick", ["Leave and Attendance Policy"]),
    ("Ask for overtime or swap a shift", ["Overtime and Shift Scheduling Policy"]),
    ("Claim expenses after a business trip", ["Expense and Travel Policy"]),
    ("Book business travel", ["Expense and Travel Policy"]),
    ("Raise a purchase request", ["Procurement and Purchasing Procedure"]),
    ("A supplier offered you a gift", ["Employee Code of Conduct"]),
    ("Leaving the company: returning your equipment", ["Employee Onboarding and Offboarding Procedure", "IT Asset Management and Equipment Return Policy"]),
    ("Your first week: accounts and equipment", ["Employee Onboarding and Offboarding Procedure"]),
    ("Bring a visitor into the office", ["Visitor and Physical Security Policy"]),
    ("What to do when the fire alarm sounds", ["Fire and Emergency Evacuation Procedure"]),
    ("Report a workplace incident or near miss", ["Workplace Incident Reporting and Response", "Health and Safety Policy"]),
    ("Get certified to drive a forklift", ["Warehouse Safety and Forklift Operation Procedure", "Training and Certification Policy"]),
    ("Use a pool vehicle or delivery van", ["Vehicle and Fleet Usage Policy"]),
    ("Report a damaged shipment", ["Shipment Damage and Claims Procedure"]),
    ("Ask for a copy of your personal data", ["Personal Data Request Procedure"]),
    ("Throw away confidential papers", ["Printing and Confidential Document Disposal Policy", "Clean Desk and Clear Screen Policy"]),
    ("Posting about work on social media", ["Social Media Policy"]),
    ("Raise a concern confidentially", ["Whistleblowing Policy"]),
    ("Complete your mandatory training", ["Training and Certification Policy"]),
]

NUMBER = re.compile(r"\b\d+(?:[.,]\d+)?\s*(?:%|eur|minutes?|hours?|days?|weeks?|months?|years?|characters?|attempts?)?",
                    re.I)


def source_text(part, limit=9000):
    text = "\n\n".join(f"{h}\n{t}" for h, t in part["sections"].items())
    return text[:limit]


def write_article(title, sources):
    if gc.DRY:
        facts = " ".join(f["fact"] for f in gc.FACTS["facts"] if f["owner"] in [s["doc"]["title"] for s in sources])
        return (f"This article explains how to {title.lower()}. {facts}\n\n1. Open the ServiceDesk portal.\n"
                "2. Follow the steps on screen.\n\nIf this does not help, raise a request in the ServiceDesk portal.")
    docs = "\n\n".join(f"SOURCE {s['doc']['id']} - {s['doc']['title']}\n{source_text(s)}" for s in sources)
    prompt = (
        f"Write a help center article for employees of {gc.FACTS['company']} titled '{title}'.\n"
        "Audience: ordinary employees, not IT staff. Plain, friendly, short sentences.\n"
        "Rules:\n"
        "- Use ONLY information from the sources and company-wide facts below. Do not invent rules, numbers, names, "
        "codes or steps that are not there. If the sources do not cover a detail, leave it out.\n"
        "- Copy numbers, deadlines, app names and codes exactly.\n"
        "- Only give steps the sources actually describe. Do not invent menu names, buttons or screens.\n"
        "- Stay on this article's topic. Leave out facts about other topics, even if they are in the sources.\n"
        "- Every step must make sense for an employee; never tell them to do something pointless or contradictory.\n"
        "- 150 to 300 words. Start with one sentence saying when this article helps. Then numbered steps or short "
        "bullet points. End with: 'If this does not help, raise a request in the ServiceDesk portal.'\n"
        "- Plain text only: no headings, no bold, no tables. Lists start with '1. ' or '- '.\n\n"
        f"Company-wide facts:\n{gc.registry_text()}\n\n{docs}")
    return gc.clean_section(gc.chat(prompt, system=gc.system_prompt(), temperature=0.4, ctx=16384), title)


def article_questions(title, body):
    if gc.DRY:
        first = re.split(r"(?<=[.!?])\s", body.strip())[0]
        return [{"section": title, "question": f"How do I {title.lower()}?", "answer": "Follow the article.",
                 "quote": first}]
    prompt = (
        f"Below is the help article '{title}'. Write 2 or 3 questions an employee might type into a help chat that this "
        "article answers.\nRules:\n"
        "- Everyday words, not the article's phrasing (keep names, numbers and codes).\n"
        "- At least one question should describe the employee's situation instead of naming the topic "
        "(for example 'I typed my password wrong a few times and now I can't log in').\n"
        "- The answer is short (at most 15 words) and supported by one sentence of the article.\n"
        "- 'quote' is that sentence copied character for character. 'section' is always the article title.\n\n"
        f"ARTICLE:\n{body}\n\nReturn only JSON: {{\"questions\": [{{\"section\": \"{title}\", \"question\": \"...\", "
        "\"answer\": \"...\", \"quote\": \"...\"}]}")
    data = gc.chat_json(prompt, gc.list_schema("questions", gc.QA_ITEM), ctx=8192, temperature=0.3)
    return data.get("questions", [])


def ungrounded_numbers(body, sources):
    allowed = gc.norm(" ".join(source_text(s, 10 ** 6) for s in sources) + " " + gc.registry_text())
    found = {gc.norm(m.group(0)) for m in NUMBER.finditer(body)}
    return sorted(n for n in found if re.search(r"\d", n) and n not in allowed and not re.fullmatch(r"[1-9]\.?", n))


def main():
    ap = argparse.ArgumentParser(description="Help center articles built from corpus v2, with their own answer key.")
    ap.add_argument("--out", default="generated", help="same folder as generate_corpus.py --out")
    ap.add_argument("--facts", default=str(Path(__file__).with_name("company_facts.json")))
    ap.add_argument("--model", default=gc.MODEL)
    ap.add_argument("--limit", type=int, help="stop after N new articles")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    gc.DRY, gc.MODEL = args.dry_run, args.model
    gc.FACTS = json.loads(Path(args.facts).read_text(encoding="utf-8"))
    out = Path(args.out)
    parts_dir = out / "answer_key" / "parts"
    if not parts_dir.exists():
        sys.exit(f"No corpus found in {out}. Run generate_corpus.py --out {out} first.")
    by_title = {}
    for p in parts_dir.glob("*.json"):
        part = json.loads(p.read_text(encoding="utf-8"))
        if part["doc"]["status"] == "Current" and "sections" in part:
            by_title[part["doc"]["title"]] = part
    articles_dir = out / "articles"
    article_parts = out / "answer_key" / "article_parts"
    articles_dir.mkdir(parents=True, exist_ok=True)
    article_parts.mkdir(parents=True, exist_ok=True)
    if not gc.DRY:
        gc.check_ollama()

    t0, done, missing = time.time(), 0, []
    for i, (title, source_titles) in enumerate(ARTICLES, 1):
        art_id = f"ART-{i:03d}"
        part_path = article_parts / f"{art_id}.json"
        if part_path.exists():
            print(f"  skip (done): {art_id}")
            continue
        if args.limit and done >= args.limit:
            break
        sources = [by_title[t] for t in source_titles if t in by_title]
        if len(sources) != len(source_titles):
            missing.append(art_id)
            print(f"  skip (source missing): {art_id} {title}")
            continue
        print(f"  {art_id}: {title}")
        body = write_article(title, sources)
        questions, dropped = gc.valid_questions(article_questions(title, body), {title: body})
        flagged = ungrounded_numbers(body, sources)
        print(f"    kept {len(questions)} questions, dropped {dropped}"
              + (f", numbers not in sources: {flagged}" if flagged else ""))
        name = f"{art_id}_{gc.slug(title)}.md"
        (articles_dir / name).write_text(f"# {title}\n\n{body}\n", encoding="utf-8")
        part = {"doc": {"id": art_id, "title": title, "file": name, "sources": [s["doc"]["id"] for s in sources]},
                "body": body, "questions": questions, "dropped_questions": dropped, "ungrounded_numbers": flagged}
        part_path.write_text(json.dumps(part, indent=2), encoding="utf-8")
        done += 1

    golden, flagged_articles, dropped_total = [], [], 0
    for p in sorted(article_parts.glob("*.json")):
        part = json.loads(p.read_text(encoding="utf-8"))
        doc = part["doc"]
        dropped_total += part.get("dropped_questions", 0)
        if part.get("ungrounded_numbers"):
            flagged_articles.append({"id": doc["id"], "numbers": part["ungrounded_numbers"]})
        for n, q in enumerate(part["questions"], 1):
            golden.append({"id": f"{doc['id']}-Q{n:02d}", "type": "article", "question": q["question"],
                           "answer": q["answer"], "expected_doc": doc["id"], "expected_section": None,
                           "quote": q["quote"], "source_docs": doc["sources"], "tags": []})
    key = out / "answer_key"
    with (key / "articles_golden.jsonl").open("w", encoding="utf-8") as fh:
        for g in golden:
            fh.write(json.dumps(g, ensure_ascii=False) + "\n")
    manifest = {"model": gc.MODEL, "dry_run": gc.DRY, "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
                "articles": len(list(article_parts.glob("*.json"))), "questions": len(golden),
                "dropped_questions": dropped_total, "missing_sources": missing,
                "articles_with_ungrounded_numbers": flagged_articles}
    (key / "articles_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"\nDone: {done} new articles ({(time.time() - t0) / 60:.1f} min), {len(golden)} questions in the answer key")
    if flagged_articles:
        print(f"Check these articles by hand, they contain numbers not found in their sources: "
              f"{[a['id'] for a in flagged_articles]}")
    if missing:
        print(f"Skipped because a source document is missing: {missing}")


if __name__ == "__main__":
    main()
