import json, sys
from playwright.sync_api import sync_playwright

# Build a 310-row QC seed: rows 1..309 benign, last row QC-1 with nominal 0 / measured 112
qc = []
for i in range(1, 310):
    qc.append({
        "id": i, "status": "已确认", "pending": False, "abnormal": False,
        "质控编号": f"QC-{i:04d}", "标称值": "100", "实测值": "100",
        "登记编号": f"QC-{i:04d}", "负责人": "记录员", "生效版本": "v1", "附注": "",
    })
qc.append({
    "id": 310, "status": "已确认", "pending": False, "abnormal": False,
    "质控编号": "QC-1", "标称值": "0", "实测值": "112",
    "登记编号": "QC-1", "负责人": "记录员", "生效版本": "v1", "附注": "缺标称基准",
})
seed = {"qc": qc}
init = "window.localStorage.setItem('lab-analysis-desk:entries', %s);" % json.dumps(json.dumps(seed, ensure_ascii=False))

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/usr/bin/chromium", args=["--no-sandbox","--disable-dev-shm-usage"])
    page = browser.new_page(viewport={"width":390,"height":844}, is_mobile=True, has_touch=True)
    page.add_init_script(init)
    page.goto("http://127.0.0.1:4173/qc", wait_until="networkidle")
    page.wait_for_selector("table.data-table tbody tr")
    rows = page.locator("table.data-table tbody tr")
    print("row count:", rows.count())
    last_btn = page.locator("[data-testid='action-310-记录质控']")
    print("last btn count:", last_btn.count())
    box = last_btn.bounding_box()
    print("last action bounding box:", box)
    doc_y = page.evaluate("el => { const r = el.getBoundingClientRect(); return {top_viewport: r.top, doc_y: r.top + window.scrollY, scrollHeight: document.documentElement.scrollHeight, innerH: window.innerHeight}; }", last_btn.element_handle())
    print("positions:", doc_y)
    # find QC-1 row by text
    qc1_row = page.locator("tr", has_text="QC-1").last
    print("QC-1 row testid:", qc1_row.get_attribute("data-testid"))
    # run the qc cross check
    page.locator("[data-testid='cross-action-btn']", has_text="检查质控样偏离").click()
    page.wait_for_timeout(300)
    badge = page.locator(".cross-status-badge").inner_text()
    print("badge:", badge)
    items = page.locator(".cross-check-item").count()
    print("check items:", items)
    print("body text snippet:", page.locator(".cross-result-head").inner_text())
    browser.close()
