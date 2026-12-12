import uuid
from datetime import date
from decimal import Decimal
import pytest
import pytest_asyncio
from httpx import AsyncClient, ASGITransport
from sqlalchemy import text

from app.main import app
from app.database.session import engine


@pytest_asyncio.fixture(scope="module", autouse=True)
async def ensure_soft_delete_columns():
    async with engine.begin() as conn:
        await conn.execute(text("ALTER TABLE expenses ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE;"))
        await conn.execute(text("ALTER TABLE expenses ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE;"))
        await conn.execute(text("ALTER TABLE expenses ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES users(id) ON DELETE SET NULL;"))
        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_expenses_is_deleted ON expenses(is_deleted);"))
        await conn.execute(text("ALTER TABLE salary_records ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE;"))
        await conn.execute(text("ALTER TABLE salary_records ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE;"))
        await conn.execute(text("ALTER TABLE salary_records ADD COLUMN IF NOT EXISTS deleted_by UUID REFERENCES users(id) ON DELETE SET NULL;"))
        await conn.execute(text("CREATE INDEX IF NOT EXISTS ix_salary_records_is_deleted ON salary_records(is_deleted);"))


async def _login(client: AsyncClient, username: str, password: str) -> str:
    res = await client.post("/api/auth/login", json={"username": username, "password": password})
    assert res.status_code == 200, f"Login failed for {username}: {res.text}"
    return res.json()["access_token"]


@pytest.mark.asyncio
async def test_delete_expense_auth_and_not_found():
    random_id = str(uuid.uuid4())
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        unauth = await client.delete(f"/api/expenses/{random_id}")
        assert unauth.status_code == 401

        teacher_token = await _login(client, "TCH001", "Teacher@1234")
        teacher_res = await client.delete(
            f"/api/expenses/{random_id}",
            headers={"Authorization": f"Bearer {teacher_token}"},
        )
        assert teacher_res.status_code == 403

        admin_token = await _login(client, "ADM001", "Admin@1234")
        missing_res = await client.delete(
            f"/api/expenses/{random_id}",
            headers={"Authorization": f"Bearer {admin_token}"},
        )
        assert missing_res.status_code == 404


@pytest.mark.asyncio
async def test_delete_expense_with_audit_and_exclusions():
    unique_title = f"Delete Test Expense {uuid.uuid4().hex[:8]}"
    today_str = str(date.today())
    exp_amount = 777.50

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        admin_token = await _login(client, "ADM001", "Admin@1234")
        headers = {"Authorization": f"Bearer {admin_token}"}

        cat_res = await client.get("/api/expenses/categories", headers=headers)
        assert cat_res.status_code == 200
        categories = cat_res.json()
        assert len(categories) > 0
        category = categories[0]

        before_list = (await client.get("/api/expenses", headers=headers)).json()
        before_total = before_list["total"]
        before_amount = Decimal(str(before_list["total_amount"]))

        create_res = await client.post(
            "/api/expenses",
            json={
                "category_id": category["id"],
                "title": unique_title,
                "amount": exp_amount,
                "expense_date": today_str,
                "payment_mode": "UPI",
                "transaction_reference": "TEST-DEL-REF",
                "notes": "Throwaway note for delete audit test",
            },
            headers=headers,
        )
        assert create_res.status_code == 201
        expense_id = create_res.json()["id"]

        after_create_list = (await client.get("/api/expenses", headers=headers)).json()
        assert after_create_list["total"] == before_total + 1
        assert Decimal(str(after_create_list["total_amount"])) == before_amount + Decimal(str(exp_amount))

        del_res = await client.delete(f"/api/expenses/{expense_id}", headers=headers)
        assert del_res.status_code == 200
        assert del_res.json()["id"] == expense_id

        # Already deleted -> 404 on second DELETE and on PATCH
        del_again = await client.delete(f"/api/expenses/{expense_id}", headers=headers)
        assert del_again.status_code == 404

        patch_deleted = await client.patch(
            f"/api/expenses/{expense_id}",
            json={"title": "Should Fail", "edit_reason": "Deleted"},
            headers=headers,
        )
        assert patch_deleted.status_code == 404

        # Excluded from expenses list, totals, and counts
        after_delete_list = (await client.get(f"/api/expenses?search={unique_title}", headers=headers)).json()
        assert after_delete_list["total"] == 0
        assert after_delete_list["items"] == []

        after_delete_all = (await client.get("/api/expenses", headers=headers)).json()
        assert after_delete_all["total"] == before_total
        assert Decimal(str(after_delete_all["total_amount"])) == before_amount

        # Excluded from reports/expenses
        rep_exp = (await client.get(f"/api/reports/expenses?search={unique_title}", headers=headers)).json()
        assert rep_exp["items"] == []
        assert rep_exp["total"] == 0

        # Audit log preserves full snapshot
        audit_res = await client.get(
            f"/api/audit?action=EXPENSE_DELETED&search={unique_title}",
            headers=headers,
        )
        assert audit_res.status_code == 200
        audit_items = audit_res.json()["items"]
        assert len(audit_items) == 1
        entry = audit_items[0]
        assert entry["action"] == "EXPENSE_DELETED"
        assert entry["entity_type"] == "EXPENSE"
        assert entry["entity_id"] == expense_id
        snap = entry["parsed_details"]
        assert snap["title"] == unique_title
        assert float(snap["amount"]) == exp_amount
        assert snap["category"] == category["name"]
        assert snap["expense_date"] == today_str
        assert snap["payment_mode"] == "UPI"
        assert snap["notes"] == "Throwaway note for delete audit test"
        assert snap["deleted_by"]
        assert snap["deleted_at"]


@pytest.mark.asyncio
async def test_delete_salary_record_with_audit_and_exclusions():
    unique_emp = f"Delete Test Staff {uuid.uuid4().hex[:6]}"
    today_str = str(date.today())
    month_year = date.today().strftime("%Y-%m")

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        admin_token = await _login(client, "ADM001", "Admin@1234")
        headers = {"Authorization": f"Bearer {admin_token}"}

        before_sal = (await client.get("/api/expenses/salaries", headers=headers)).json()
        before_total = before_sal["total"]
        before_paid = Decimal(str(before_sal["total_paid_amount"]))

        create_sal = await client.post(
            "/api/expenses/salaries",
            json={
                "employee_type": "STAFF",
                "employee_name_snapshot": unique_emp,
                "month_year": month_year,
                "salary_amount": 5000.0,
                "due_date": today_str,
                "notes": "Payroll delete test",
            },
            headers=headers,
        )
        assert create_sal.status_code == 201
        rec_id = create_sal.json()["id"]

        pay_res = await client.post(
            f"/api/expenses/salaries/{rec_id}/pay",
            json={
                "paid_amount": 5000.0,
                "payment_mode": "BANK_TRANSFER",
                "payment_date": today_str,
                "notes": "Paid for test",
            },
            headers=headers,
        )
        assert pay_res.status_code == 200

        del_sal = await client.delete(f"/api/expenses/salaries/{rec_id}", headers=headers)
        assert del_sal.status_code == 200

        del_sal_again = await client.delete(f"/api/expenses/salaries/{rec_id}", headers=headers)
        assert del_sal_again.status_code == 404

        slip_res = await client.get(f"/api/expenses/salaries/{rec_id}/slip", headers=headers)
        assert slip_res.status_code == 404

        after_sal = (await client.get("/api/expenses/salaries", headers=headers)).json()
        assert after_sal["total"] == before_total
        assert Decimal(str(after_sal["total_paid_amount"])) == before_paid

        audit_res = await client.get(
            f"/api/audit?action=SALARY_DELETED&search={unique_emp}",
            headers=headers,
        )
        assert audit_res.status_code == 200
        items = audit_res.json()["items"]
        assert len(items) == 1
        snap = items[0]["parsed_details"]
        assert snap["employee_name"] == unique_emp
        assert float(snap["salary_amount"]) == 5000.0
        assert float(snap["paid_amount"]) == 5000.0
        assert snap["deleted_by"]
        assert snap["deleted_at"]
