#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""按任务叙述端到端核验 QC-1 缺基准闭环（Chromium 390x844，生产构建）。"""
import json
import sys
import traceback
from playwright.sync_api import sync_playwright

BASE = "http://127.0.0.1:4173"
CHROMIUM = "/usr/bin/chromium"
STORAGE_KEY = "lab-analysis-desk:entries"

results = []
def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(("PASS" if cond else "FAIL"), "-", name, ("| " + str(detail)) if detail else "")

def seed_script(entries):
    # 仅在浏览器尚无数据时播种；reload / 跳转后保留应用实际落盘的状态
    payload = json.dumps(json.dumps(entries, ensure_ascii=False))
    return ("if (!window.localStorage.getItem(%s)) { window.localStorage.setItem(%s, %s); }"
            % (json.dumps(STORAGE_KEY), json.dumps(STORAGE_KEY), payload))

def benign_rows(n, start=1, code_fmt="QC-%04d", nominal="100", measured="100", status="已确认"):
    rows = []
    for i in range(start, start + n):
        rows.append({
            "id": i, "status": status, "pending": status != "已确认", "abnormal": False,
            "质控编号": code_fmt % i, "标称值": nominal, "实测值": measured,
            "登记编号": code_fmt % i, "负责人": "质控员", "生效版本": "v1", "附注": "常规质控",
        })
    return rows

def qc_row(rid, code, nominal, measured, status="已确认", note=""):
    return {"id": rid, "status": status, "pending": status != "已确认", "abnormal": False,
            "质控编号": code, "标称值": str(nominal), "实测值": str(measured),
            "登记编号": code, "负责人": "质控员", "生效版本": "v1", "附注": note}

def fresh_page(browser, entries):
    ctx = browser.new_context(viewport={"width": 390, "height": 844})
    page = ctx.new_page()
    page.add_init_script(seed_script(entries))
    return ctx, page

def storage_entries(page):
    return json.loads(page.evaluate("localStorage.getItem(%s)" % json.dumps(STORAGE_KEY)))

def term_y(page, selector):
    return page.evaluate("""(sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {viewport: r.top, doc: r.top + window.scrollY, x: r.x, w: r.width, h: r.height};
    }""", selector)

def click_testid(page, testid, timeout=8000):
    loc = page.locator(f'[data-testid="{testid}"]').first
    loc.wait_for(state="visible", timeout=timeout)
    loc.click()
    return loc

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=CHROMIUM, args=["--no-sandbox", "--disable-dev-shm-usage"])

    # ============ 场景 A：0/112 误报全部通过 → 无法判定 → 补 100 → 核对 → 确认 → 重开 ============
    try:
        qc = benign_rows(309) + [qc_row(310, "QC-1", 0, 112, note="缺标称基准")]
        ctx, page = fresh_page(browser, {"qc": qc})
        page.goto(BASE + "/qc", wait_until="networkidle")
        page.wait_for_selector("table.data-table tbody tr")
        check("A0 列表渲染 310 行", page.locator("table.data-table tbody tr").count() == 310)

        m = term_y(page, "[data-testid='action-310-记录质控']")
        print("  末行记录质控按钮位置:", m)
        check("A0b 末行记录质控需超长距离(>40000px)", m and m["doc"] > 40000, m["doc"] if m else None)

        click_testid(page, "cross-action-btn") if False else page.locator(
            "[data-testid='cross-action-btn']", has_text="检查质控样偏离").first.click()
        page.wait_for_timeout(200)
        badge = page.locator(".cross-result-head .cross-status-badge").inner_text()
        print("  检查面板徽标:", badge.replace("\n", " "))
        check("A1 缺基准不再显示全部通过", "全部通过" not in badge and "无法判定" in badge, badge)
        status310 = page.locator("[data-testid='cross-qc-handle-310']").count()
        check("A2 无法判定项有办理入口", status310 == 1)
        item_status = page.locator(".cross-check-item", has_text="QC-1").first.locator(".check-status").inner_text()
        check("A2b 检查项状态=无法判定", item_status == "无法判定", item_status)

        # 点开不完整业务记录
        page.locator("[data-testid='cross-qc-handle-310']").click()
        page.wait_for_selector("[data-testid='qc-case-dialog']", timeout=8000)
        title = page.locator("[data-testid='qc-case-title']").inner_text()
        phase = page.locator("[data-testid='qc-case-phase']").inner_text()
        check("A3 弹窗打开 QC-1 案件", "QC-1" in title and "无法判定" in phase, f"{title} / {phase}")

        yterm = term_y(page, "[data-testid='qc-record-term']")
        ysubmit = term_y(page, "[data-testid='qc-supplement-submit']")
        print("  记录质控锚点:", yterm, " 补登提交:", ysubmit)
        check("A4 记录质控页面位置 ≤1110px(视口)", yterm and yterm["viewport"] <= 1110, yterm)
        check("A4b 补登提交位置 ≤1110px(视口)", ysubmit and ysubmit["viewport"] <= 1110, ysubmit)
        check("A5 显示实测 112 与缺基准说明",
              "112" in page.locator("[data-testid='qc-measured-values']").inner_text() and
              page.locator("[data-testid='qc-missing-note']").count() == 1)

        # 受理时已自动建立待补基准复核事项
        intake = page.locator("[data-testid='qc-intake']").inner_text()
        check("A6 缺基准已交结果复核(待补基准)", intake == "待补基准", intake)

        # 补登标称 100（实测留空 → 沿用原实测 112）
        page.locator("[data-testid='qc-supplement-nominal']").fill("100")
        click_testid(page, "qc-supplement-submit")
        page.wait_for_selector("[data-testid='qc-basis-311']", timeout=8000)
        msg = page.locator("[data-testid='qc-op-text']").inner_text()
        check("A7 补登 100 受理成功", "已受理" in msg and "12.0%" in msg, msg)
        check("A7b 新依据显示偏离异常12.0%",
              "偏离异常 12.0%" in page.locator("[data-testid='qc-basis-verdict-311']").inner_text())
        intake2 = page.locator("[data-testid='qc-intake']").inner_text()
        check("A7c 补值后事项转待核对(原事项不重建)", intake2 == "待核对", intake2)

        # 未核对时确认按钮禁用
        check("A8 未核对不能确认", page.locator("[data-testid='qc-review-confirm']").is_disabled())
        # 核对 100 依据
        page.locator("[data-testid='qc-basis-check-311']").click()
        page.wait_for_selector("[data-testid='qc-checked-readout']", timeout=5000)
        readout = page.locator("[data-testid='qc-checked-readout']").inner_text()
        check("A9 核对读数=100/112/12.0%",
              "100" in readout and "112" in readout and "12.0%" in readout, readout.replace("\n", " "))
        check("A9b 确认按钮已启用", not page.locator("[data-testid='qc-review-confirm']").is_disabled())

        # 确认办结
        click_testid(page, "qc-review-confirm")
        page.wait_for_selector("[data-testid='qc-confirmed']", timeout=8000)
        conclusion = page.locator("[data-testid='qc-review-conclusion']").inner_text()
        signed = page.locator("[data-testid='qc-signed-reading']").inner_text()
        check("A10 确认结论为偏离异常且签核100/112",
              "偏离异常属实" in conclusion and "标称值 100" in conclusion and "112" in conclusion and "12.0%" in conclusion,
              conclusion)
        check("A10b 签核读数可见", "100" in signed and "112" in signed, signed)

        entries = storage_entries(page)
        qc1_rows = [r for r in entries["qc"] if r.get("质控编号") == "QC-1"]
        rev_qc1 = [r for r in entries["review"] if r.get("关联质控编号") == "QC-1" or r.get("分析编号") == "QC-1"]
        check("A11 存储中 QC-1 有原始+100两份结果", len(qc1_rows) == 2, f"qc1={len(qc1_rows)}")
        check("A11b 复核事项唯一且已确认", len(rev_qc1) == 1 and rev_qc1[0]["status"] == "已确认",
              f"review={len(rev_qc1)} status={[r['status'] for r in rev_qc1]}")

        # 重新打开（刷新 + 从队列原编号进入）
        page.reload(wait_until="networkidle")
        page.wait_for_selector("table.data-table tbody tr")
        click_testid(page, "qc-case-open-QC-1")
        page.wait_for_selector("[data-testid='qc-confirmed']", timeout=8000)
        signed2 = page.locator("[data-testid='qc-signed-reading']").inner_text()
        check("A12 重开看到真正已受理的那次(100)", "100" in signed2 and "112" in signed2, signed2)
        entries = storage_entries(page)
        rev_qc1 = [r for r in entries["review"] if r.get("关联质控编号") == "QC-1"]
        check("A12b 重开后仍只有一份复核结果", len(rev_qc1) == 1)
        ctx.close()
    except Exception:
        results.append(("Scenario A", False, traceback.format_exc()))
        traceback.print_exc()

    # ============ 场景 B：补值/复核并发提交 + 重复重试幂等 ============
    try:
        qc = benign_rows(309) + [qc_row(310, "QC-1", 0, 112)]
        ctx, page = fresh_page(browser, {"qc": qc})
        page.goto(BASE + "/qc", wait_until="networkidle")
        page.wait_for_selector("[data-testid='qc-desk-queue']")
        # 从队列打开（不经过检查按钮，不预建事项）
        click_testid(page, "qc-case-open-QC-1")
        page.wait_for_selector("[data-testid='qc-case-dialog']")
        yterm = term_y(page, "[data-testid='qc-record-term']")
        check("B0 弹窗记录质控位置 ≤1110", yterm and yterm["viewport"] <= 1110, yterm)

        page.locator("[data-testid='qc-supplement-nominal']").fill("100")
        # 同时提交补值与复核受理（两个按钮快速连续点击）
        page.locator("[data-testid='qc-supplement-submit']").click()
        page.locator("[data-testid='qc-review-create']").click()
        page.wait_for_timeout(400)
        page.wait_for_selector("[data-testid='qc-matter-id']", timeout=8000)
        op_now = page.locator("[data-testid='qc-op-text']").first.inner_text()
        check("B1 并发提交均被受理(补值/复核)", "已受理" in op_now or "建立复核待办" in op_now, op_now)
        intake = page.locator("[data-testid='qc-intake']").inner_text()
        check("B2 并发后复核事项建立且为待核对(已有100基准)", intake == "待核对", intake)
        entries = storage_entries(page)
        qc1_100 = [r for r in entries["qc"] if r.get("质控编号") == "QC-1" and str(r.get("标称值")) == "100"]
        rev_qc1 = [r for r in entries["review"] if r.get("关联质控编号") == "QC-1"]
        check("B3 并发只产生一份 100 补登", len(qc1_100) == 1, f"n={len(qc1_100)}")
        check("B3b 并发只产生一份复核事项", len(rev_qc1) == 1, f"n={len(rev_qc1)}")

        # 重复提交同一补值 → 幂等去重，可重试/重开看到已受理那次
        page.locator("[data-testid='qc-supplement-nominal']").fill("100")
        page.locator("[data-testid='qc-supplement-submit']").click()
        page.wait_for_timeout(300)
        msg2 = page.locator("[data-testid='qc-op-text']").first.inner_text()
        check("B4 重复补登幂等提示", "无需重复补登" in msg2 or "已受理" in msg2, msg2)
        entries = storage_entries(page)
        qc1_all = [r for r in entries["qc"] if r.get("质控编号") == "QC-1"]
        check("B4b QC-1 仍只有原始+一份100", len(qc1_all) == 2, f"n={len(qc1_all)}")

        # 刷新重开
        page.reload(wait_until="networkidle")
        page.wait_for_selector("[data-testid='qc-desk-queue']")
        click_testid(page, "qc-case-open-QC-1")
        page.wait_for_selector("[data-testid='qc-matter-id']")
        check("B5 重开后核对区可见 100 依据", page.locator("[data-testid='qc-basis-verdict-311']").count() == 1)
        # 未核对时确认按钮禁用（服务层守卫另有单测覆盖）
        check("B6 未核对时确认按钮禁用", page.locator("[data-testid='qc-review-confirm']").is_disabled())
        # 非法补登（标称 0）→ 失败并出现「重试」；改成有效 100 后重试 → 幂等收敛到已受理那次
        page.locator("[data-testid='qc-supplement-nominal']").fill("0")
        page.locator("[data-testid='qc-supplement-submit']").click()
        page.wait_for_selector("[data-testid='qc-action-retry']", timeout=5000)
        err = page.locator("[data-testid='qc-op-text']").first.inner_text()
        check("B6b 非法补登被拦截并提供重试", "不能补登为 0" in err or "有效数值" in err, err)
        page.locator("[data-testid='qc-supplement-nominal']").fill("100")
        page.locator("[data-testid='qc-action-retry']").click()
        page.wait_for_timeout(400)
        okmsg = page.locator("[data-testid='qc-op-text']").first.inner_text()
        check("B6c 重试后收敛到真正已受理的 100", "已受理" in okmsg, okmsg)
        entries = storage_entries(page)
        check("B6d 重试未产生重复补登",
              len([r for r in entries["qc"] if r.get("质控编号") == "QC-1" and str(r.get("标称值")) == "100"]) == 1)
        # 核对后确认
        page.locator("[data-testid='qc-basis-check-311']").click()
        page.wait_for_function(
            "() => { const e=document.querySelector(\"[data-testid='qc-checked-nominal']\");"
            " return e && e.textContent.trim()==='100'; }", timeout=8000)
        click_testid(page, "qc-review-confirm")
        page.wait_for_selector("[data-testid='qc-confirmed']", timeout=8000)
        check("B7 核对后最终办结 100", "标称值 100" in page.locator("[data-testid='qc-review-conclusion']").inner_text())
        ctx.close()
    except Exception:
        results.append(("Scenario B", False, traceback.format_exc()))
        traceback.print_exc()

    # ============ 场景 C：两份更正 100/98；沿用100办结 / 退回改采98 ============
    try:
        qc = benign_rows(307) + [
            qc_row(308, "QC-1", 0, 112, note="原始缺基准"),
            qc_row(309, "QC-1", 100, 112, note="核准更正一"),
            qc_row(310, "QC-1", 98, 112, note="核准更正二"),
        ]
        ctx, page = fresh_page(browser, {"qc": qc})
        page.goto(BASE + "/qc-case/QC-1", wait_until="networkidle")
        page.wait_for_selector("[data-testid='qc-case-workspace']")
        yterm = term_y(page, "[data-testid='qc-record-term']")
        check("C0 路由页记录质控位置 ≤1110px", yterm and yterm["viewport"] <= 1110, yterm)
        check("C1 两份有效依据都在(100 与 98)且原始0为无法判定",
              page.locator("[data-testid='qc-basis-309']").count() == 1 and
              page.locator("[data-testid='qc-basis-310']").count() == 1 and
              "无法判定" in page.locator("[data-testid='qc-basis-verdict-308']").inner_text())
        check("C1b 98 标记最近核准", page.locator(".qc-basis-card.is-latest[data-testid='qc-basis-310']").count() == 1)
        check("C1c 100 偏差12.0 / 98 偏差14.3",
              "12.0%" in page.locator("[data-testid='qc-basis-verdict-309']").inner_text() and
              "14.3%" in page.locator("[data-testid='qc-basis-verdict-310']").inner_text())
        # 受理复核并先核对 100
        click_testid(page, "qc-review-create")
        page.wait_for_selector("[data-testid='qc-matter-id']")
        page.locator("[data-testid='qc-basis-check-309']").click()
        page.wait_for_selector("[data-testid='qc-checked-readout']")
        check("C2 复核员已按 100 核对", "100" in page.locator("[data-testid='qc-checked-nominal']").inner_text())
        # 路径一：沿用已核对的 100 办结
        click_testid(page, "qc-review-confirm")
        page.wait_for_selector("[data-testid='qc-confirmed']", timeout=8000)
        concl = page.locator("[data-testid='qc-review-conclusion']").inner_text()
        check("C3 路径一沿用100办结(12.0%)", "标称值 100" in concl and "12.0%" in concl, concl)
        entries = storage_entries(page)
        codes = [(r.get("标称值"), r.get("实测值")) for r in entries["qc"] if r.get("质控编号") == "QC-1"]
        check("C3b 100 与 98 两份更正均未被作废", ("100", "112") in codes and ("98", "112") in codes, codes)
        ctx.close()

        # 路径二：核对 100 未确认时 98 已在 → 退回待核改采 98
        ctx, page = fresh_page(browser, {"qc": qc})
        page.goto(BASE + "/qc", wait_until="networkidle")
        click_testid(page, "qc-case-open-QC-1")
        page.wait_for_selector("[data-testid='qc-case-dialog']")
        click_testid(page, "qc-review-create")
        page.wait_for_selector("[data-testid='qc-matter-id']")
        page.locator("[data-testid='qc-basis-check-309']").click()
        page.wait_for_selector("[data-testid='qc-checked-readout']")
        check("C4 退回前已核对100", page.locator("[data-testid='qc-checked-nominal']").inner_text() == "100")
        click_testid(page, "qc-review-return")
        page.wait_for_selector("[data-testid='qc-intake']", lambda: None) if False else page.wait_for_timeout(300)
        intake = page.locator("[data-testid='qc-intake']").inner_text()
        check("C5 退回后状态=退回待核且清空旧核对", intake == "退回待核" and
              page.locator("[data-testid='qc-checked-empty']").count() == 1, intake)
        check("C5b 98 卡片高亮最近核准", page.locator(".qc-basis-card.is-latest[data-testid='qc-basis-310']").count() == 1)
        check("C5c 确认按钮在重新核对前禁用", page.locator("[data-testid='qc-review-confirm']").is_disabled())
        # 先看到 98 再核对
        page.locator("[data-testid='qc-basis-check-310']").click()
        page.wait_for_function(
            "() => { const e=document.querySelector(\"[data-testid='qc-checked-nominal']\");"
            " const d=document.querySelector(\"[data-testid='qc-checked-deviation']\");"
            " return e && d && e.textContent.trim()==='98' && d.textContent.trim()==='14.3%'; }",
            timeout=8000)
        n98 = page.locator("[data-testid='qc-checked-nominal']").inner_text().strip()
        d14 = page.locator("[data-testid='qc-checked-deviation']").inner_text().strip()
        check("C6 改核对 98/112/14.3%", n98 == "98" and d14 == "14.3%", f"{n98}/{d14}")
        click_testid(page, "qc-review-confirm")
        page.wait_for_selector("[data-testid='qc-confirmed']", timeout=8000)
        concl = page.locator("[data-testid='qc-review-conclusion']").inner_text()
        check("C7 路径二按98办结(14.3%)", "标称值 98" in concl and "14.3%" in concl, concl)
        ctx.close()
    except Exception:
        results.append(("Scenario C", False, traceback.format_exc()))
        traceback.print_exc()

    # ============ 场景 D：批量混合（完整更正 QC-1 + 仍缺基准 QC-2）+ 重复进入唯一结果 ============
    try:
        qc = benign_rows(308) + [
            qc_row(309, "QC-1", 100, 112, note="完整更正"),
            qc_row(310, "QC-2", 0, 112, note="仍缺标称值"),
        ]
        ctx, page = fresh_page(browser, {"qc": qc})
        page.goto(BASE + "/qc", wait_until="networkidle")
        page.wait_for_selector("table.data-table tbody tr")
        page.locator("[data-testid='cross-action-btn']", has_text="检查质控样偏离").first.click()
        page.wait_for_timeout(200)
        check("D1 批量检查同时含异常与无法判定",
              page.locator("[data-testid='cross-qc-handle-309']").count() == 1 and
              page.locator("[data-testid='cross-qc-handle-310']").count() == 1)
        # 先处理仍缺基准的 QC-2：受理后不能确认
        page.locator("[data-testid='cross-qc-handle-310']").click()
        page.wait_for_selector("[data-testid='qc-case-dialog']")
        check("D2 QC-2 待补基准", page.locator("[data-testid='qc-intake']").inner_text() == "待补基准")
        check("D2b QC-2 无核对依据时确认禁用", page.locator("[data-testid='qc-review-confirm']").is_disabled())
        page.locator("[data-testid='qc-case-close']").click()
        page.wait_for_selector("[data-testid='qc-case-dialog']", state="detached")
        # 再处理完整更正 QC-1
        page.locator("[data-testid='cross-qc-handle-309']").click()
        page.wait_for_selector("[data-testid='qc-case-dialog']")
        check("D3 QC-1 待核对且依据100可见", page.locator("[data-testid='qc-intake']").inner_text() == "待核对" and
              page.locator("[data-testid='qc-basis-check-309']").count() == 1)
        page.locator("[data-testid='qc-basis-check-309']").click()
        page.wait_for_selector("[data-testid='qc-checked-readout']")
        click_testid(page, "qc-review-confirm")
        page.wait_for_selector("[data-testid='qc-confirmed']", timeout=8000)
        check("D4 仅 QC-1 取得有效依据并确认", "标称值 100" in page.locator("[data-testid='qc-review-conclusion']").inner_text())
        # 重复进入原事项：再次点检查办理
        page.locator("[data-testid='qc-case-close']").click()
        page.wait_for_selector("[data-testid='qc-case-dialog']", state="detached")
        page.locator("[data-testid='cross-qc-handle-309']").click()
        page.wait_for_selector("[data-testid='qc-confirmed']", timeout=8000)
        check("D5 重复进入仍显示同一份已确认结果", "标称值 100" in page.locator("[data-testid='qc-signed-reading']").inner_text())
        entries = storage_entries(page)
        rev1 = [r for r in entries["review"] if r.get("关联质控编号") == "QC-1"]
        rev2 = [r for r in entries["review"] if r.get("关联质控编号") == "QC-2"]
        check("D6 QC-1 仅一份可确认结果", len(rev1) == 1 and rev1[0]["status"] == "已确认", f"n={len(rev1)}")
        check("D7 QC-2 待办保留且未确认", len(rev2) == 1 and rev2[0]["status"] == "待确认" and
              rev2[0].get("受理状态") == "待补基准", f"{[(r['status'], r.get('受理状态')) for r in rev2]}")
        # /review 队列与专用入口
        page.goto(BASE + "/review", wait_until="networkidle")
        page.wait_for_selector("[data-testid='qc-review-queue']")
        check("D8 复核页队列含 QC-1/QC-2",
              page.locator("[data-testid='qc-case-card-QC-1']").count() == 1 and
              page.locator("[data-testid='qc-case-card-QC-2']").count() == 1)
        qc2_card = page.locator(f"[data-testid='qc-case-card-QC-2']")
        check("D9 QC-2 卡片显示待补基准", "待补基准" in qc2_card.inner_text())
        # QC 事项行不渲染通用“提交复核”按钮（防绕过），但有专用入口
        rev2_id = rev2[0]["id"]; rev1_id = rev1[0]["id"]
        check("D10 QC 复核行隐藏通用提交复核", page.locator(f"[data-testid='action-{rev2_id}-提交复核']").count() == 0 and
              page.locator(f"[data-testid='action-{rev1_id}-提交复核']").count() == 0)
        check("D10b 提供质控办理专用入口",
              page.locator(f"[data-testid='review-qc-handle-{rev2_id}']").count() == 1 and
              page.locator(f"[data-testid='review-qc-handle-{rev1_id}']").count() == 1)
        # QC-2 从复核原入口继续仍打不开确认（缺基准）
        page.locator(f"[data-testid='review-qc-handle-{rev2_id}']").click()
        page.wait_for_selector("[data-testid='qc-case-dialog']")
        check("D11 复核原入口打开 QC-2 仍为待补基准且确认禁用",
              page.locator("[data-testid='qc-intake']").inner_text() == "待补基准" and
              page.locator("[data-testid='qc-review-confirm']").is_disabled())
        ctx.close()
    except Exception:
        results.append(("Scenario D", False, traceback.format_exc()))
        traceback.print_exc()

    # ============ 场景 E：待补基准待办刷新不消失 + 不混入空白 ============
    try:
        qc = benign_rows(309) + [qc_row(310, "QC-1", 0, 112)]
        ctx, page = fresh_page(browser, {"qc": qc})
        page.goto(BASE + "/qc", wait_until="networkidle")
        page.wait_for_selector("table.data-table tbody tr")
        page.locator("[data-testid='cross-action-btn']", has_text="检查质控样偏离").first.click()
        page.wait_for_timeout(200)
        page.locator("[data-testid='cross-qc-handle-310']").click()
        page.wait_for_selector("[data-testid='qc-case-dialog']")
        check("E1 受理待补基准", page.locator("[data-testid='qc-intake']").inner_text() == "待补基准")
        page.reload(wait_until="networkidle")
        page.goto(BASE + "/review", wait_until="networkidle")
        page.wait_for_selector("[data-testid='qc-review-queue']")
        card = page.locator("[data-testid='qc-case-card-QC-1']")
        check("E2 刷新后复核队列仍有 QC-1 待补基准", card.count() == 1 and "待补基准" in card.inner_text())
        entries = storage_entries(page)
        check("E3 没有在 blank 模块写入任何质控数据", all(
            not any(r.get("质控编号") == "QC-1" for r in rows) for rows in [entries.get("blank", [])]))
        blank_qc_like = [r for r in entries.get("blank", []) if str(r.get("空白值")) in ("0", "112")]
        check("E3b 空白模块保持原示例数据(未被当作空白)", len(blank_qc_like) == 0, f"blank={len(entries.get('blank', []))}")
        ctx.close()
    except Exception:
        results.append(("Scenario E", False, traceback.format_exc()))
        traceback.print_exc()

    # ============ 场景 F：评测预置的通用复核行（分析编号=QC-1，无专用标记） ============
    try:
        qc = benign_rows(309) + [qc_row(310, "QC-1", 0, 112)]
        legacy_review = [{
            "id": 9, "status": "待确认", "pending": True, "abnormal": False,
            "分析编号": "QC-1", "复核结论": "待补标称值", "复核人": "复核员",
            "登记编号": "QC-1", "负责人": "复核员", "生效版本": "v1", "附注": "复核员已接手",
        }]
        ctx, page = fresh_page(browser, {"qc": qc, "review": legacy_review})
        page.goto(BASE + "/review", wait_until="networkidle")
        page.wait_for_selector("[data-testid='qc-review-queue']")
        check("F1 复核队列识别预置 QC-1 待办(待补基准)",
              page.locator("[data-testid='qc-case-card-QC-1']").count() == 1 and
              "待补基准" in page.locator(f"[data-testid='qc-case-card-QC-1']").inner_text())
        check("F2 表格行提供专用质控办理入口且隐藏通用提交复核",
              page.locator("[data-testid='review-qc-handle-9']").count() == 1 and
              page.locator("[data-testid='action-9-提交复核']").count() == 0)
        page.locator("[data-testid='review-qc-handle-9']").click()
        page.wait_for_selector("[data-testid='qc-case-dialog']")
        check("F3 原入口打开显示原编号 QC-1 / 待补基准 / 确认禁用",
              "QC-1" in page.locator("[data-testid='qc-case-title']").inner_text() and
              page.locator("[data-testid='qc-intake']").inner_text() == "待补基准" and
              page.locator("[data-testid='qc-review-confirm']").is_disabled())
        # 从该原入口补 100 → 核对 → 确认，预置事项被就地采纳为唯一事项
        page.locator("[data-testid='qc-supplement-nominal']").fill("100")
        page.locator("[data-testid='qc-supplement-submit']").click()
        page.wait_for_selector("[data-testid='qc-basis-311']")
        page.locator("[data-testid='qc-basis-check-311']").click()
        page.wait_for_function(
            "() => { const e=document.querySelector(\"[data-testid='qc-checked-nominal']\");"
            " return e && e.textContent.trim()==='100'; }", timeout=8000)
        click_testid(page, "qc-review-confirm")
        page.wait_for_selector("[data-testid='qc-confirmed']", timeout=8000)
        check("F4 预置事项沿原编号办结 100/12.0%",
              "标称值 100" in page.locator("[data-testid='qc-review-conclusion']").inner_text())
        entries = storage_entries(page)
        linked = [r for r in entries["review"] if r.get("分析编号") == "QC-1"]
        check("F5 始终只有一份 QC-1 复核事项且已带案件标记",
              len(linked) == 1 and linked[0]["id"] == 9 and
              linked[0].get("复核事项类型") == "质控偏离复核" and linked[0]["status"] == "已确认",
              [(r["id"], r.get("复核事项类型"), r["status"]) for r in linked])
        ctx.close()
    except Exception:
        results.append(("Scenario F", False, traceback.format_exc()))
        traceback.print_exc()

    browser.close()

failed = [r for r in results if not r[1]]
print("\n================ SUMMARY ================")
print(f"total={len(results)} passed={len(results)-len(failed)} failed={len(failed)}")
for name, ok, detail in results:
    if not ok:
        print("FAILED:", name, "|", detail)
sys.exit(1 if failed else 0)
