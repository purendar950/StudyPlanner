"""Bank layouts shared by the private snapshot builder and its coverage check."""


def question_routes(banks):
    for route, digest in banks.items():
        # Exam views repeat the topic questions. The Best index holds counts only.
        if "/exam/" not in route and route != "ssc/best/index":
            yield route, digest


def maths_chapter(route, doc):
    questions = doc["questions"]
    if route.startswith("ssc/best/"):
        # A question can occur in several tests. Index each referenced ID once,
        # in its first test's order. Never fabricate exam names or years.
        refs = dict.fromkeys(str(ref) for test in doc["tests"] for ref in test["ids"])
        return doc["name"], {ref: questions[ref] for ref in refs}

    root = doc["topicTree"][0]
    for exam in root.get("exams", []):
        for yr in exam["years"]:
            for mock in yr["mocks"]:
                for ref in mock["ids"]:
                    q = questions.get(str(ref))
                    if q is not None:
                        q["e"] = q.get("e") or exam["name"]
                        q["y"] = q.get("y") or yr["year"]
    return root["name"], questions
