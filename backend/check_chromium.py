from playwright.sync_api import sync_playwright


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True)
        browser.close()
