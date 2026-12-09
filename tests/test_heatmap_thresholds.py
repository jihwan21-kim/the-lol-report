"""Run against the demo with Python Playwright and Chromium (port 3007 by default)."""
import os
import unittest

from playwright.sync_api import expect, sync_playwright


class HeatmapThresholdTest(unittest.TestCase):
    def test_comparison_counts_and_pagination(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
            page = browser.new_page(viewport={"width": 390, "height": 844})
            page.goto(os.getenv("VOTE_AUDIT_URL", "http://localhost:3007/vote-audit"), wait_until="networkidle")
            heatmap = page.get_by_role("table", name="Vote counts by humor and response-time threshold")
            summary = page.get_by_role("table", name="Response-time threshold comparison")

            def rows():
                return heatmap.locator("tbody tr").evaluate_all(
                    "(rows) => rows.map(row => Array.from(row.cells).slice(1).map(cell => Number(cell.textContent.replaceAll(',', ''))))"
                )

            totals = [0, 0, 0]
            for index in range(5):
                data = rows()
                self.assertEqual(len(data), 20)
                for row in data:
                    for scenario in range(3):
                        totals[scenario] += sum(row[2 * scenario:2 * scenario + 2])
                if index < 4:
                    page.get_by_role("button", name="Show next 20 humors").click()
            self.assertEqual(totals, [5500, 8004, 5359])
            expect(page.get_by_role("button", name="Show next 20 humors")).to_be_disabled()
            page.get_by_role("button", name="Show previous 20 humors").click()
            expect(heatmap.get_by_role("rowheader").first).to_have_text("Humor 61")

            heatmap.get_by_label("Heatmap Threshold 2 seconds").select_option("1")
            expect(summary.get_by_label("Summary Threshold 2 seconds")).to_have_value("1")
            summary.get_by_label("Summary Threshold 3 seconds").select_option("1")
            expect(heatmap.get_by_label("Heatmap Threshold 3 seconds")).to_have_value("1")
            page.get_by_role("checkbox", name="Also exclude high-frequency").check()
            for row in rows():
                self.assertEqual(row[:2], row[2:4])
                self.assertEqual(row[:2], row[4:6])
            browser.close()


if __name__ == "__main__":
    unittest.main()
