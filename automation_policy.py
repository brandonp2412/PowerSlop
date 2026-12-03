"""Shared, fail-closed local automation policy."""
import json
from pathlib import Path

DEFAULT = {"notificationChannel": "email", "allowSwitch": False, "allowCreditCheck": False, "allowDirectDebit": False, "allowPurchases": False}

def load_policy(root):
    path = Path(root)/"data/automation.json"
    try:
        if path.stat().st_mode & 0o077:
            raise ValueError("Automation policy must be private")
        settings = json.loads(path.read_text())
    except FileNotFoundError:
        return DEFAULT.copy()
    if not isinstance(settings, dict) or set(settings)-DEFAULT.keys():
        raise ValueError("Invalid automation policy")
    policy = {**DEFAULT, **settings}
    if policy["notificationChannel"] not in ("email","matrix","none") or any(type(policy[k]) is not bool for k in DEFAULT if k != "notificationChannel"):
        raise ValueError("Invalid automation policy")
    return policy
