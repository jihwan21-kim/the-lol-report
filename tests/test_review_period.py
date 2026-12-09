"""Check the shared date range, review filters, and bulk operations on the demo."""
import json
import os
import unittest
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


class ReviewPeriodTest(unittest.TestCase):
    def test_date_filter_and_bulk_review(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
            page = browser.new_page(viewport={"width": 390, "height": 844})
            page.goto(os.getenv("VOTE_AUDIT_URL", "http://localhost:3007/vote-audit"), wait_until="networkidle")
            date_filter = page.get_by_role("region", name="Study period")
            expect(date_filter.get_by_label("Start date")).to_have_value("2026-10-10")
            expect(date_filter.get_by_label("End date")).to_have_value("2026-12-08")
            date_filter.get_by_label("End date").fill("2026-10-10")
            expect(date_filter).to_contain_text("of 10,000 votes")
            scope = int(date_filter.locator("p").inner_text().split(" of ")[0].replace(",", ""))
            self.assertTrue(0 < scope < 10000)
            with page.expect_download() as download:
                page.get_by_role("button", name="Export settings").click()
            snapshot = json.loads(Path(download.value.path()).read_text())
            self.assertEqual(snapshot["settings"]["dateThrough"], "2026-10-10")
            page.get_by_role("button", name="Review votes", exact=True).click()
            page.get_by_role("button", name="All votes", exact=True).click()
            expect(page.get_by_text(f"{scope} matching votes", exact=True)).to_be_visible()
            expect(page.locator("tbody tr").first).to_contain_text("2026-10-10")
            page.get_by_role("button", name="All dates").click()

            participants = page.get_by_role("button", name="Review participants", exact=True)
            participants.click()
            page.get_by_label("Participant flag").select_option("same")
            page.get_by_role("searchbox", name="Participant ID").fill("P-046")
            page.get_by_role("button", name="Exclude all matching participants (1)", exact=True).click()
            expect(page.get_by_label("Exclude participant P-046", exact=True)).to_be_checked()
            page.get_by_role("button", name="Undo", exact=True).click()
            expect(page.get_by_label("Exclude participant P-046", exact=True)).not_to_be_checked()
            page.get_by_role("button", name="View votes for P-046").click()
            page.get_by_label("Vote direction").select_option("up")
            page.get_by_role("button", name="Included", exact=True).click()
            page.get_by_role("button", name="Exclude all matching votes (100)", exact=True).click()
            expect(page.get_by_text("No votes match the current filters.")).to_be_visible()
            page.get_by_role("button", name="Excluded", exact=True).click()
            expect(page.get_by_text("100 matching votes", exact=True)).to_be_visible()
            page.get_by_role("button", name="Next", exact=True).click()
            expect(page.locator("tbody tr").first).to_contain_text("Manually excluded")
            page.get_by_role("button", name="Undo", exact=True).click()
            expect(page.get_by_text("No votes match the current filters.")).to_be_visible()
            page.get_by_label("Review high-frequency threshold").press("ArrowRight")
            participants.click()
            expect(page.get_by_label("Review high-frequency threshold")).to_have_value("9")
            page.get_by_role("button", name="Overview").click()
            expect(page.get_by_label("Review high-frequency threshold")).to_have_count(0)

            page.get_by_role("button", name="Charts & comparison").click()
            page.locator('input[type="file"]').set_input_files({
                "name": "date.json", "mimeType": "application/json", "buffer": json.dumps(snapshot).encode()
            })
            expect(date_filter.get_by_label("End date")).to_have_value("2026-10-10")
            expect(date_filter).to_contain_text(f"{scope} of 10,000 votes")
            snapshot["settings"].pop("dateThrough")
            snapshot["voteFingerprint"] = "fe33d775d5c4d6a8de81613c39cb8f81c9fe842b7d9201f3fd46431c4d1eab86"
            page.locator('input[type="file"]').set_input_files({
                "name": "old-demo.json", "mimeType": "application/json", "buffer": json.dumps(snapshot).encode()
            })
            expect(date_filter).to_contain_text("10,000 of 10,000 votes")
            browser.close()


if __name__ == "__main__":
    unittest.main()
