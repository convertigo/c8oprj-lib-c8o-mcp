# Definition syntax by example

Read when: Definition syntax by example. Summary: `convertigo://guides/workflow-engine`.
Previous: `convertigo://guides/workflow-engine/tool-rail`. Next: `convertigo://guides/workflow-engine/definition-options`.

---

## Definition syntax

```json
{
  "workflowKey": "purchase-request",
  "title": "Purchase request",
  "description": "Shown in the catalog of requests",
  "category": "Purchasing",
  "roles": [{ "key": "Manager", "label": "Manager" }, { "key": "Finance", "label": "Finance" }, { "key": "Buyer", "label": "Buyer" }],
  "startRoles": [],
  "readRoles": [],
  "instanceTitle": "=concat(data.item, ' (', data.quantity, ')')",
  "uniqueBusinessKey": true,
  "notifications": { "tasks": true, "completed": false, "language": "en" },
  "fields": {
    "item": { "label": "Item", "type": "text", "required": true },
    "quantity": { "label": "Quantity", "type": "integer", "required": true, "min": 1 },
    "unitPrice": { "label": "Unit price", "type": "currency", "required": true, "min": 0.01 },
    "total": { "label": "Total", "type": "currency", "mode": "read", "valueExpr": "round(data.quantity * data.unitPrice, 2)" },
    "decisionNote": { "label": "Comment", "type": "textarea", "rows": 3 },
    "orderNumber": { "label": "Order number", "type": "text" }
  },
  "initialData": { "quantity": 1 },
  "startForm": { "title": "New purchase request", "fields": ["item", "quantity", "unitPrice"] },
  "initialState": "routing",
  "progress": ["managerReview", { "label": "Order", "states": ["ordering", "ordered"] }],
  "ui": { "followNext": true, "exitPage": "home" },
  "states": {
    "routing": {
      "entrySet": { "total": "=round(data.quantity * data.unitPrice, 2)" },
      "always": [
        { "when": "data.total >= 1000", "target": "financeReview", "label": "1000 EUR or more" },
        { "target": "managerReview", "label": "Under 1000 EUR" }
      ]
    },
    "managerReview": {
      "label": "Manager review", "color": "blue", "roles": ["Manager"],
      "timeout": { "after": "2d", "event": "escalate" }, "reminder": { "after": "1d" },
      "view": { "sections": [{ "title": "Purchase", "fields": ["item", "quantity", "total"] }], "history": true },
      "on": {
        "approve": { "label": "Approve", "target": "ordering", "button": { "color": "success" }, "set": { "approvedBy": "=actor" } },
        "reject": { "label": "Reject", "target": "rejected", "confirm": "Reject this request?", "button": { "color": "danger" },
                    "payloadForm": { "fields": [{ "name": "decisionNote", "label": "Reason", "required": true }] } },
        "escalate": { "label": "Escalate", "target": "financeReview" }
      }
    },
    "financeReview": {
      "label": "Finance review", "color": "purple", "roles": ["Finance"],
      "on": { "approve": { "label": "Approve", "target": "ordering" }, "reject": { "label": "Reject", "target": "rejected" } }
    },
    "ordering": {
      "label": "Ordering", "color": "teal", "roles": ["Buyer"],
      "on": { "ordered": { "label": "Order placed", "target": "ordered", "payloadForm": { "fields": [{ "name": "orderNumber", "required": true }] } } }
    },
    "ordered": { "label": "Ordered", "color": "green", "final": true },
    "rejected": { "label": "Rejected", "color": "red", "final": true }
  }
}
```
