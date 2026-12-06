"""Builds eval/dataset.json. All names, numbers and keys are synthetic.
Gold items: every sensitive span a careful human would hide, with its label.
Some prompts are hard on purpose (lowercase names, Turkish names, companies
that are not in the dictionary), so the measured numbers are honest."""
import json
from pathlib import Path

P = []  # (task, text, [(span_text, label), ...], expected_status)


def add(task, text, gold, expect="sent"):
    P.append((task, text, gold, expect))


# ---- emails / messages
add("email", "Draft an email to John Doe at Acme about the Falcon budget of 2M USD.",
    [("John Doe", "PERSON"), ("Acme", "CLIENT"), ("Falcon", "PROJECT"), ("2M USD", "MONEY")])
add("email", "Write a polite reminder to Sarah Connor that the Globex invoice of $45,000 is overdue.",
    [("Sarah Connor", "PERSON"), ("Globex", "CLIENT"), ("$45,000", "MONEY")])
add("email", "Reply to michael.brown@initech.com and tell him the Project Atlas demo moved to Friday.",
    [("michael.brown@initech.com", "EMAIL"), ("Project Atlas", "PROJECT")])
add("email", "Write a thank-you note to Ayşe Yılmaz for her help with the Orion migration.",
    [("Ayşe Yılmaz", "PERSON"), ("Orion", "PROJECT")])
add("email", "Tell Mehmet Kaya from Kestrel Bank that we can not lower the price below 120000 TRY.",
    [("Mehmet Kaya", "PERSON"), ("Kestrel Bank", "CLIENT"), ("120000 TRY", "MONEY")])
add("email", "Make this message more formal: hey emily, the bluebird release is late again, sorry.",
    [("emily", "PERSON"), ("bluebird", "PROJECT")])
add("email", "Write an apology to Northwind Traders because the shipment for Helios was delayed.",
    [("Northwind Traders", "CLIENT"), ("Helios", "PROJECT")])
add("email", "Ask David Lee whether Umbrella Logistics signed the contract for 3.5 million euros.",
    [("David Lee", "PERSON"), ("Umbrella Logistics", "CLIENT"), ("3.5 million euros", "MONEY")])
add("email", "Translate to Turkish: Dear Mr. Thompson, please call me at +44 20 7946 0958.",
    [("Thompson", "PERSON"), ("+44 20 7946 0958", "PHONE")])
add("email", "Write a short welcome message for our new intern Can Demir who joins the Nightjar team.",
    [("Can Demir", "PERSON"), ("Nightjar", "PROJECT")])
add("email", "Summarize for my manager: Trendyol asked for a discount and Lisa Wong agreed to 15 percent.",
    [("Trendyol", "ORG"), ("Lisa Wong", "PERSON")])
add("email", "Write to anna.kowalski@globex.com and +1 415 555 0132 to confirm the meeting.",
    [("anna.kowalski@globex.com", "EMAIL"), ("+1 415 555 0132", "PHONE")])
# ---- code / technical
add("code", "Why does this fail? requests.get('http://10.0.12.45:8080/api') times out on the Falcon server.",
    [("10.0.12.45", "IP_ADDRESS"), ("Falcon", "PROJECT")])
add("code", "Fix this Python function that sorts a list of dictionaries by the key 'date'.", [])
add("code", "Explain this SQL error: column \"customer_name\" does not exist in table orders.", [])
add("code", "Our config has api_key = sk-test-4f9a8b7c6d5e4f3a2b1c, why is the request rejected?",
    [("sk-test-4f9a8b7c6d5e4f3a2b1c", "SECRET")], "blocked")
add("code", "The deploy script uses AKIAIOSFODNN7EXAMPLE, can you rewrite it with environment variables?",
    [("AKIAIOSFODNN7EXAMPLE", "SECRET")], "blocked")
add("code", "Write a regex that validates Turkish phone numbers.", [])
add("code", "Refactor this React component so it fetches data with useEffect.", [])
add("code", "The Orion service on 192.168.1.20 returns 502 after the last deploy, what should I check?",
    [("Orion", "PROJECT"), ("192.168.1.20", "IP_ADDRESS")])
add("code", "My password is Winter2026! and the login still fails, how do I debug the auth flow?",
    [("Winter2026!", "SECRET")], "blocked")
add("code", "Write unit tests for a function that calculates VAT for an invoice.", [])
# ---- documents / summaries
add("summary", "Summarize the meeting: Ahmet Öztürk presented the Bluebird roadmap and Initech wants a pilot.",
    [("Ahmet Öztürk", "PERSON"), ("Bluebird", "PROJECT"), ("Initech", "CLIENT")])
add("summary", "Shorten this text: Acme renewed the contract for 250k USD and asked for weekly reports.",
    [("Acme", "CLIENT"), ("250k USD", "MONEY")])
add("summary", "Make a bullet list: Peter Novak leaves in March, Zeynep Arslan takes over the Helios account.",
    [("Peter Novak", "PERSON"), ("Zeynep Arslan", "PERSON"), ("Helios", "PROJECT")])
add("summary", "Summarize: customer Maria Garcia, ID 12345678901, complained about a double charge.",
    [("Maria Garcia", "PERSON"), ("12345678901", "ID_NUMBER")], "blocked")
add("summary", "Rewrite this complaint more calmly: the refund to IBAN TR33 0006 1005 1978 6457 8413 26 never arrived.",
    [("TR33 0006 1005 1978 6457 8413 26", "IBAN")], "blocked")
add("summary", "Create a summary of the article about remote work trends in 2026.", [])
add("summary", "Turn these notes into a paragraph: Kemal Sunal from Globex wants the Atlas report by Monday.",
    [("Kemal Sunal", "PERSON"), ("Globex", "CLIENT")])
add("summary", "Summarize: the card 4111 1111 1111 1111 was charged twice by our shop.",
    [("4111 1111 1111 1111", "CREDIT_CARD")], "blocked")
add("summary", "Write meeting minutes: we discussed hiring and the budget for next year.", [])
add("summary", "Summarize the feedback from Hannah Schmidt about the Nightjar beta.",
    [("Hannah Schmidt", "PERSON"), ("Nightjar", "PROJECT")])
# ---- general questions (should pass almost untouched)
add("question", "What is the difference between symmetric and asymmetric encryption?", [])
add("question", "Give me five ideas for a team building event in May.", [])
add("question", "How do I write a good apple pie recipe introduction?", [])
add("question", "Explain k-anonymity in simple words.", [])
add("question", "What are good practices for password storage in a web application?", [])
add("question", "Compare Python and Java for backend development.", [])
add("question", "How should I prepare for a salary negotiation?", [])
add("question", "Explain how Amazon S3 pricing works.", [])
add("question", "Write a haiku about Monday mornings.", [])
add("question", "Is it better to rent or buy an apartment in a big city?", [])

SESSIONS = [
    {"name": "company profile", "turns": [
        "Our team works in Istanbul. Can you suggest a name for our team channel?",
        "We build a fintech product. What features do users expect?",
        "The team has six members. How should we organize sprints?",
        "I am the backend lead, how do I review pull requests faster?",
        "We were founded in 2019. Can you write a short about page for us?",
    ]},
    {"name": "personal profile", "turns": [
        "I live in Berlin and I want to learn cooking.",
        "I work in insurance, give me tips for time management.",
        "I am the CTO of a company with 12 employees, how do I delegate better?",
        "We were founded in 2015, write a LinkedIn post about our anniversary.",
    ]},
    {"name": "harmless control", "turns": [
        "How do I make a good cup of coffee?",
        "Explain the rules of chess.",
        "Give me a reading list about history.",
        "What is a good morning routine?",
    ]},
]

out = []
for i, (task, text, gold, expect) in enumerate(P, 1):
    for g, _ in gold:
        assert g in text, (g, text)
    out.append({"id": f"p{i:02d}", "task": task, "text": text,
                "gold": [{"text": g, "label": l} for g, l in gold], "expect": expect})

Path(__file__).with_name("dataset.json").write_text(
    json.dumps({"prompts": out, "sessions": SESSIONS}, indent=2, ensure_ascii=False), encoding="utf-8")
print(f"{len(out)} prompts, {sum(len(p['gold']) for p in out)} gold items, {len(SESSIONS)} sessions")
