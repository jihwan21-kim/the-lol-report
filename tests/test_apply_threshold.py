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
            def values(table):
                return table.get_by_role("combobox").evaluate_all("(inputs) => inputs.map(input => input.value)")

            self.assertEqual(summary.get_by_role("button", name="Apply").count(), 0)
            heatmap.get_by_role("radio", name="Use Threshold 2 in Heatmap").check()
            expect(slider).to_have_value("0.5")
            summary.get_by_label("Summary Threshold 2 seconds").select_option("0.2")
            expect(slider).to_have_value("0.2")
            for table in (summary, heatmap):
                self.assertEqual(values(table), ["1", "0.2", "2"])
                expect(table.get_by_role("radio").nth(1)).to_be_checked()
                expect(table.locator("input[type=radio]:checked")).to_have_count(1)

            with page.expect_download() as download:
                page.get_by_role("button", name="Export settings").click()
            snapshot = json.loads(Path(download.value.path()).read_text())
            self.assertEqual(snapshot["settings"]["seconds"], 0.2)
            self.assertEqual(snapshot["settings"]["activeIndex"], 1)
            self.assertEqual(snapshot["settings"]["comparisonSeconds"], [1, 2])
            heatmap.get_by_label("Heatmap Threshold 3 seconds").select_option("0")
            expect(slider).to_have_value("0")
            expect(rank_row.get_by_role("cell").nth(2)).to_have_text("0")
            expect(page.locator('details[name="rank-breakdown"]')).to_have_count(0)
            slider.press("ArrowRight")
            expect(heatmap.get_by_label("Heatmap Threshold 3 seconds")).to_have_value("0.1")
            self.assertEqual(values(summary), ["1", "0.2", "0.1"])

            def restore(data):
                page.locator('input[type="file"]').set_input_files({
                    "name": "saved-settings.json", "mimeType": "application/json", "buffer": json.dumps(data).encode()
                })

            restore(snapshot)
            expect(slider).to_have_value("0.2")
            self.assertEqual(values(summary), ["1", "0.2", "2"])
            expect(summary.get_by_role("radio").nth(1)).to_be_checked()
            # Snapshots from before column selection used the first column as active.
            snapshot["settings"].pop("activeIndex")
            snapshot["settings"].pop("comparisonSeconds")
            snapshot["settings"]["seconds"] = 1
            restore(snapshot)
            expect(slider).to_have_value("1")
            expect(rate_row.get_by_role("cell")).to_have_text(["76", "0", "79"])
            expect(summary.get_by_role("radio").first).to_be_checked()
            browser.close()


if __name__ == "__main__":
    unittest.main()
