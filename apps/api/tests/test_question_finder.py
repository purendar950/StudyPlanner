import pytest

from app.services.question_finder import prepare_search, rank_question


def score(query, question, mode="similar", concepts=(), **metadata):
    return rank_question(prepare_search(query, mode, list(concepts)), {"question": question, **metadata})


def test_exact_matches_each_language_separately_and_decodes_pack_html():
    question = {
        "en": "&lt;p&gt;The <b>cost</b>&amp;nbsp;price, of a pen?&lt;/p&gt;",
        "hi": "कलम का क्रय मूल्य १०० रुपये है।",
    }
    assert score("COST price OF", question, "exact") == 100
    assert score("क्रय मूल्य 100", question, "exact") == 100
    assert score("pen कलम", question, "exact") == 0
    assert score("cost pen", question, "exact") == 0
    assert score("क्रय मूल", question, "exact") == 0


def test_exact_excludes_labels_choices_solutions_and_paper_citations():
    body = {
        "question": "What is 4 + 2? [SSC CGL 2024 Shift 1]",
        "topic": "Arithmetic",
        "tags": ["Addition"],
        "option_1": "six",
        "solution_text": "four plus two",
    }
    for text in ("SSC CGL", "2024", "Arithmetic", "addition", "six", "four plus two", "sum"):
        assert rank_question(prepare_search(text, "exact", ["4 + 2"]), body) == 0


@pytest.mark.parametrize("query", ["", "  ", "???", "what is", "show me all questions", "प्रश्न दिखाओ"])
def test_generic_queries_do_not_match_even_with_ai_expansions(query):
    assert score(query, "What is the cost price?", concepts=["cost price"]) == 0


def test_train_description_needs_the_platform_despite_topic_or_ai_hints():
    search = prepare_search(
        "Find questions where a train crosses a platform in SSC CGL 2024",
        "similar",
        ["trains", "train passes", "speed", "time speed and distance"],
    )
    for question in (
        "A train passes a 50 metre long platform in 20 seconds.",
        "एक रेलगाड़ी प्लेटफ़ॉर्म को पार करती है।",
    ):
        assert 0 < rank_question(search, {"question": question}) < 100
    for question in (
        "A train crosses a pole. What is its speed?",
        "Calculate the speed from the given time and distance.",
        "A train stops at a platform.",
    ):
        assert rank_question(search, {"question": question, "topic": "Problems on Trains"}) == 0


@pytest.mark.parametrize("scope", ["SSC CGL Tier-1 2024", "RRB Group D 2022", "NTPC UG 2025"])
def test_exam_scope_is_not_a_required_stem_term(scope):
    assert score(f"find questions about two successive discounts in {scope}", "Two consecutive discounts.") > 0
    assert score(f"find questions in {scope}", "A train [SSC CGL 2024]") == 0
    assert score("Who won in 2024?", "Who won in 2023?") == 0


def test_authorship_requires_the_book_name():
    search = prepare_search("who wrote Indica", "similar", ["author", "books and authors", "इंडिका के लेखक"])
    assert rank_question(search, {"question": "Who wrote Indica?"}) == 100
    assert 0 < rank_question(search, {"question": "Name the author of Indica."}) < 100
    assert rank_question(search, {"question": {"hi": "इंडिका किसने लिखी थी?"}}) > 0
    assert rank_question(search, {"question": "Who wrote these books?", "topic": "Books and authors"}) == 0
    assert rank_question(search, {"question": "Who wrote this indicator guide?"}) == 0


def test_double_discount_refuses_single_discount_even_with_chapter_hints():
    search = prepare_search(
        "profit and loss questions involving double discounts",
        "similar",
        ["profit", "loss", "discount", "marked price", "successive discounts"],
    )
    for question in (
        "A shopkeeper offers two consecutive discounts of 10% and 15%.",
        "Find a single discount equivalent to two discounts of 20% and 30%.",
        "दो क्रमिक छूट के बाद विक्रय मूल्य ज्ञात करें।",
    ):
        assert 0 < rank_question(search, {"question": question}) < 100
    assert rank_question(search, {
        "topic": "Profit, Loss and Discount",
        "question": "A shopkeeper discounts the marked price by 20%. Find his profit or loss.",
    }) == 0


def test_similar_prefers_stem_then_specific_tags_and_respects_boundaries():
    query = "find questions about compound interest"
    full = score(query, "The interest is compounded annually. Find the compound amount.")
    tagged = score(query, "Calculate the interest amount.", tags=[{"en": "Compound Interest"}])
    topic = score(query, "Find the sum.", topic="Compound Interest")
    assert 100 > full > tagged > topic > 0
    assert score(query, "Find the simple interest.", topic="Interest") == 0
    assert score("DI", "A discount is offered on a digital clock.", topic="Distance") == 0


def test_synonym_and_translation_can_find_a_rephrased_question():
    assert score("synonym", "Choose the closest meaning of the word.", concepts=["closest meaning"]) > 0
    assert score("solar system", {"hi": "सौर मंडल का सबसे बड़ा ग्रह कौन सा है?"}, concepts=["सौर मंडल"]) > 0


def test_numbers_and_operators_must_match_whole_tokens_in_order():
    assert score("12 × 5", "Simplify 12 &amp;times; 5", "exact") == 100
    assert score("12 × 5", "Simplify 12 + 5", "exact") == 0
    assert score("12.5", "112.5", "exact") == 0
    assert score("500", "₹500,000", "exact") == 0
    assert score("123456", "₹1,23,456", "exact") == 100
    assert score("what is 20% of 500", "Calculate 20 percent of 500.") > 0
    assert score("what is 20% of 500", "Calculate 500 percent of 20.") == 0
    assert score("what is 20% of 500", "Calculate 120% of 500.") == 0
    assert score("2 + 2", "What is 2 + 3?") == 0


@pytest.mark.parametrize("question", [None, {}, {"en": None, "hi": []}, "<br>"])
def test_absent_stems_are_skipped(question):
    assert score("profit", question, topic="profit") == 0
