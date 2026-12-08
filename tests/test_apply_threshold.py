import json
import os
import unittest
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


class ApplyThresholdTest(unittest.TestCase):
    def test_apply_and_restore(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
            page = browser.new_page(viewport={"width": 390, "height": 844})
            page.goto(os.getenv("VOTE_AUDIT_URL", "http://localhost:3007/vote-audit"), wait_until="networkidle")
            summary = page.get_by_role("table", name="Response-time threshold comparison")
            heatmap = page.get_by_role("table", name="Vote counts by humor and response-time threshold")
            slider = page.get_by_role("slider", name="Minimum response time in seconds")
            rate_row = summary.get_by_role("row", name="Humors with a funny-rate change", exact=False)
            rank_row = summary.get_by_role("row", name="Humors with a rank change", exact=False)
            expect(rate_row.get_by_role("cell")).to_have_text(["76", "0", "79"])
            expect(rank_row.get_by_role("cell")).to_have_text(["81", "17", "82"])
            with page.expect_download() as download:
                page.get_by_role("button", name="Export settings").click()
            snapshot = json.loads(Path(download.value.path()).read_text())
            heatmap.get_by_role("button", name="Apply 0.5 s", exact=True).click()
            expect(slider).to_have_value("0.5")
            expect(summary.get_by_role("columnheader", name="Active · 0.5 s")).to_be_visible()
            expect(rank_row.get_by_role("cell").first).to_have_text("17")
            summary.get_by_label("Summary Compare 1").select_option("0")
            expect(slider).to_have_value("0.5")
            summary.get_by_role("button", name="Apply 0.0 s", exact=True).click()
            expect(slider).to_have_value("0")
            expect(rate_row.get_by_role("cell").first).to_have_text("0")
            expect(rank_row.get_by_role("cell").first).to_have_text("0")
            expect(page.locator('details[name="rank-breakdown"]')).to_have_count(0)
            page.get_by_label("Minimum response time in seconds").press("ArrowRight")
            expect(summary.get_by_role("columnheader", name="Active · 0.1 s")).to_be_visible()
            # Import a settings file in the earlier format, which had no comparison cutoffs.
            snapshot["settings"].pop("comparisonSeconds")
            page.locator('input[type="file"]').set_input_files({
                "name": "saved-settings.json", "mimeType": "application/json", "buffer": json.dumps(snapshot).encode()
            })
            expect(slider).to_have_value("1")
            expect(rate_row.get_by_role("cell")).to_have_text(["76", "0", "79"])
            expect(heatmap.get_by_label("Heatmap Compare 1")).to_have_value("0.5")
            browser.close()


if __name__ == "__main__":
    unittest.main()
