"""Exercise participant drill-down and overlapping exclusions on the public demo."""
import os
import unittest

from playwright.sync_api import expect, sync_playwright


class VoteReviewTest(unittest.TestCase):
    def test_participant_and_individual_review(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
            page = browser.new_page(viewport={"width": 390, "height": 844})
            page.goto(os.getenv("VOTE_AUDIT_URL", "http://localhost:3007/vote-audit"), wait_until="networkidle")
            participants = page.get_by_role("button", name="Review participants", exact=True)
            participants.click()
            row = page.get_by_role("row").filter(has=page.get_by_role("button", name="View votes for P-001", exact=True))
            expect(row).to_contain_text("0 additional votes")
            row.get_by_role("button").click()
            expect(page.get_by_text("100 matching votes")).to_be_visible()
            first = page.get_by_role("row").filter(has=page.get_by_label("Exclude vote 1", exact=True))
            expect(first).to_contain_text("Under 1.0 s")
            expect(first.get_by_role("rowheader")).to_have_text("Humor 1")
            first.get_by_role("checkbox").check()
            expect(first).to_contain_text("Manually excluded")
            first.get_by_role("checkbox").uncheck()
            expect(first).to_contain_text("Excluded")
            expect(first).not_to_contain_text("Manually excluded")
            page.get_by_role("button", name="Clear participant filter").click()
            expect(page.get_by_text("10000 matching votes")).to_be_visible()

            participants.click()
            row = page.get_by_role("row").filter(has=page.get_by_role("button", name="View votes for P-046", exact=True))
            expect(row).to_contain_text("100 additional votes")
            row.get_by_role("checkbox").check()
            row.get_by_role("button").click()
            vote = page.get_by_role("row").filter(has=page.get_by_label("Exclude vote 4501", exact=True))
            expect(vote).to_contain_text("Participant excluded")
            vote.get_by_role("checkbox").check()
            participants.click()
            row.get_by_role("checkbox").uncheck()
            expect(row).to_contain_text("99 additional votes")
            row.get_by_role("button").click()
            expect(vote).to_contain_text("Manually excluded")
            vote.get_by_role("checkbox").uncheck()
            expect(vote).to_contain_text("Included")
            page.get_by_role("button", name="Excluded", exact=True).click()
            expect(page.get_by_text("No votes match the current filters.")).to_be_visible()
            browser.close()


if __name__ == "__main__":
    unittest.main()
