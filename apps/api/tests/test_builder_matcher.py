import unittest

from app.services import builder_matcher as bm


class BuilderMatcherTests(unittest.TestCase):
    def test_di_word_boundary_blocks_discount_distance_coordinate(self):
        self.assertFalse(bm.has_term("RRB Maths · Profit, Loss & Discount", "di"))
        self.assertFalse(bm.has_term("RRB CEN 2024 TIME SPEED AND DISTANCE", "di"))
        self.assertFalse(bm.has_term("RRB CEN 2025 HEIGHT AND DISTANCE", "di"))
        self.assertFalse(bm.has_term("RRB CEN 2024 COORDINATE GEOMETRY", "di"))
        self.assertFalse(bm.has_term("Find difficult questions", "di"))
        self.assertTrue(bm.has_term("RRB CEN 2025 DATA INTERPRETATION (DI)", "di"))
        self.assertTrue(bm.has_term("RRB CEN 2025 DATA INTERPRETATION (DI)", "data interpretation"))

    def test_prompt_topic_detection_no_false_positives(self):
        self.assertEqual(bm.detect_topics_in_prompt("find rrb ntpc di question"), ["data interpretation"])
        self.assertEqual(bm.detect_topics_in_prompt("find difficult percentage questions"), ["percentage"])
        self.assertEqual(bm.detect_topics_in_prompt("30 moderate algebra questions"), ["algebra"])
        self.assertNotIn("data interpretation", bm.detect_topics_in_prompt("periodic table chemistry"))

    def test_expand_topic_terms_and_question_matching(self):
        t_terms, s_phrases = bm.expand_topic_terms(["data interpretation"])
        self.assertIn("di", t_terms)
        self.assertNotIn("di", s_phrases)
        self.assertNotIn("table", t_terms)

        # Exact topic tag match
        self.assertEqual(
            bm.match_question_topic({"topic": "Data Interpretation", "question": {"en": "Answer below."}}, t_terms, s_phrases),
            "topic",
        )
        # Unambiguous stem phrase match inside untagged full mock
        self.assertEqual(
            bm.match_question_topic(
                {"topic": "Maths", "question": {"en": "Study the following bar graph and answer the question."}},
                t_terms,
                s_phrases,
            ),
            "stem",
        )
        # False positives strictly rejected
        self.assertIsNone(
            bm.match_question_topic(
                {"topic": "Discount", "question": {"en": "A shopkeeper gives a discount of 20% on marked price."}},
                t_terms,
                s_phrases,
            )
        )
        self.assertIsNone(
            bm.match_question_topic(
                {"topic": "Time, Speed & Distance", "question": {"en": "A train covers a distance of 120 km."}},
                t_terms,
                s_phrases,
            )
        )
        self.assertIsNone(
            bm.match_question_topic(
                {"topic": "Chemistry", "question": {"en": "Who created the modern periodic table?"}},
                t_terms,
                s_phrases,
            )
        )

    def test_return_all_and_marking_scheme(self):
        self.assertTrue(bm.detect_return_all("find rrb ntpc di question", has_explicit_count=False))
        self.assertFalse(bm.detect_return_all("make 30 rrb ntpc di questions", has_explicit_count=True))
        self.assertFalse(bm.detect_return_all("ssc cgl tier 1 full mock", has_explicit_count=False))

        self.assertEqual(bm.infer_marking_scheme(["ntpcg", "ntpc-ug"], "find rrb ntpc di question"), (1.0, 0.33))
        self.assertEqual(bm.infer_marking_scheme(["cgl"], "ssc cgl 30 profit loss"), (2.0, 0.5))
        self.assertEqual(bm.infer_marking_scheme(["cgl"], "ssc cgl tier 2 mock"), (3.0, 1.0))
        self.assertEqual(bm.infer_marking_scheme(["cpo"], "cpo geometry"), (1.0, 0.25))

    def test_diagram_detection(self):
        self.assertTrue(bm.question_has_diagram({"question": {"en": "Look <img src='x.png'>"}}))
        self.assertTrue(bm.question_has_diagram({"question": {"en": "Chart"}, "option_1": {"en": "<svg></svg>"}}))
        self.assertTrue(bm.question_has_diagram({"question_image": "https://cdn/q.png"}))
        self.assertFalse(bm.question_has_diagram({"question": {"en": "What is 20% of 500?"}}))
