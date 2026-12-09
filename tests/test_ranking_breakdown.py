"""Browser regression test. Install Python Playwright and Chromium, then run
python tests/test_ranking_breakdown.py with the demo server on port 3007.
"""

import os
import unittest

from playwright.sync_api import expect, sync_playwright


class RankingBreakdownTest(unittest.TestCase):
    def test_rank_breakdown(self):
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(
                executable_path=os.environ.get("CHROMIUM_PATH"),
                args=["--disable-gpu", "--no-sandbox"],
            )
            page = browser.new_page(viewport={"width": 390, "height": 844})
            page.goto(os.environ.get("VOTE_AUDIT_URL", "http://localhost:3007/vote-audit"))
            page.get_by_label("Minimum response time in seconds").focus()
            page.keyboard.press("ArrowLeft")
            page.keyboard.press("ArrowRight")
            items = page.locator('details[name="rank-breakdown"]')
            expect(items).to_have_count(10)

            for item in items.all():
                item.locator("summary").focus()
                page.keyboard.press("Enter")
                expect(item.get_by_role("table")).to_be_visible()
                expect(page.locator('details[name="rank-breakdown"][open]')).to_have_count(1)
                name = item.locator("summary .font-semibold").inner_text()
                index = int(name.split()[1]) - 1
                # Count Funny responses independently from the demo vote fixture.
                def funny(person):
                    if person < 45:
                        follows = (person * 13 + index * 19) % 10 < 9
                        return (index % 4 < 2) == follows
                    if person < 55:
                        return person < 50
                    return (person * 37 + index * 13) % 100 < 15 + index * 23 % 71

                for label, voters in [("Before", range(100)), ("After", range(45, 100)), ("Excluded", range(45))]:
                    cells = item.get_by_role("row", name=label).get_by_role("cell")
                    total = len(voters)
                    positive = sum(funny(person) for person in voters)
                    for i, count in enumerate([positive, total - positive]):
                        self.assertEqual(cells.nth(i).inner_text().split(), [str(count), f"{100 * count / total:.1f}%"])
                    expect(cells.nth(2)).to_have_text(str(total))

            page.keyboard.press("Enter")
            expect(page.locator('details[name="rank-breakdown"][open]')).to_have_count(0)
            browser.close()


if __name__ == "__main__":
    unittest.main()
