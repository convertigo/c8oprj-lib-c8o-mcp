# How a step is done and service steps

Read when: How a step is done and service steps. Summary: `convertigo://guides/workflow-engine`.
Previous: `convertigo://guides/workflow-engine/definition-options`. Next: `convertigo://guides/workflow-engine/app-pages`.

---

### How a step is done

| State option | The step is done | Notes |
|---|---|---|
| none | in a page of the application that holds `WorkflowStep` (the `requestPage` of the components) | the default: the form comes from the definition |
| `ui.page` | in that page of the application (`supplier/:instanceId`; `:instanceId` replaced) | the page loads the request (`WorkflowLoadInstanceAction`) and acts (`WorkflowActAction`), or holds `WorkflowStep` |
| `ui.component` | in a shared component (`Project.Component`) | the request page shows it in an `If` on `viewModel.ui.component` |
| `ui.form` | in a No Code Studio form (`published_<id>`) | `WorkflowStep` shows it in a frame; the bridge `lib_WorkflowEngine_c8oforms` is needed |
| `ui.url` | in a page of another application (`{instanceId}` replaced) | opened in a new tab |
| `service` | by a sequence, as the `system` actor | see below |

`ui.params`: values given to the page, component or form (`=` expressions on the request). Workflow `ui`: `followNext` (the next step of the same user opens; default true) and `exitPage` (the route the users go back to when the next step is not theirs).

Service step:

```json
"checking": {
  "service": { "call": "Erp.checkBudget", "input": { "amount": "=data.total" }, "result": "budget",
               "retries": 1, "errorTarget": "manualCheck", "errorResult": "budgetError" },
  "always": [{ "when": "data.budget.ok", "target": "review" }, { "target": "manualCheck" }]
}
```

The sequence runs without the user session: make it `Private` with `authenticatedContextRequired=false` (`serviceReady` in `workflow-catalog`) and pass everything it needs in `input`. Without `successTarget`, the `always` rules route on the `result`. `async: true` waits for a callback (`workflowCallback` with the token the sequence receives); `pendingResult` keeps the first answer. Calls in `actions` and `onEnter` take `{ call, input, result, when, onError }`.
