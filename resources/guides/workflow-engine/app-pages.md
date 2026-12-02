# Application references and the request page

Read when: Application references and the request page. Summary: `convertigo://guides/workflow-engine`.
Previous: `convertigo://guides/workflow-engine/steps`. Next: `convertigo://guides/workflow-engine/app-home`.

---

## Application side (NGX)

An application of a workflow is a request page with `WorkflowStep` and a home with `WorkflowStart` and `WorkflowTaskList`, all from `lib_WorkflowEngine_ui_ngx`. The components read the workflow and draw every step (forms, buttons in the colours of the definition, sections, notices, errors under the fields, progress, history, C8Oforms frames, steps processed by the system), act and follow the screen flow: the application has no page per step. There is no dedicated tool: three `databaseobject-tree-apply` calls (one `batch-call`) build it. Replace `<App>`, the route `request/:instanceId`, the home page `pg:Page` (route `home` in the NGX starter) and `<workflowKey>`.

1. References, so the shared components are in the palette and deploy with the application (bare names: the libraries are loaded in the workspace):

```json
{ "target": "<App>", "at": "self", "mode": "merge", "tree": { "children": [
  { "name": "lib_WorkflowEngine", "className": "references.ProjectSchemaReference", "properties": { "projectName": "lib_WorkflowEngine" } },
  { "name": "lib_WorkflowEngine_ui_ngx", "className": "references.ProjectSchemaReference", "properties": { "projectName": "lib_WorkflowEngine_ui_ngx" } } ] } }
```

2. The request page (one `WorkflowStep`; its route carries the request):

```json
{ "target": "<App>.Application.NgxApp", "at": "inside", "tree":
  { "name": "Request", "className": "ngx.components.PageComponent#PageComponent",
    "properties": { "segment": "request/:instanceId", "title": "Request", "inAutoMenu": false },
    "children": [
      { "name": "PageEnter", "className": "ngx.components.UIPageEvent#UIPageEvent", "properties": { "viewEvent": "onDidEnter" }, "children": [
        { "name": "InitInstanceId", "className": "ngx.components.UIDynamicAction#SetLocalAction", "properties": { "Property": { "mode": "PLAIN", "value": "instanceId" }, "Value": { "mode": "SCRIPT", "value": "c8oPage.navParams?.get('instanceId')" } } },
        { "name": "InitEntered", "className": "ngx.components.UIDynamicAction#SetLocalAction", "properties": { "Property": { "mode": "PLAIN", "value": "entered" }, "Value": { "mode": "SCRIPT", "value": "Date.now()" } } } ] },
      { "name": "Content", "className": "ngx.components.UIDynamicElement#Content", "children": [
        { "name": "Step", "className": "ngx.components.UIUseShared#lib_WorkflowEngine_ui_ngx.MobileApplication.Application.WorkflowStep",
          "properties": { "sharedcomponent": "lib_WorkflowEngine_ui_ngx.MobileApplication.Application.WorkflowStep" },
          "children": [
            { "name": "instanceId", "className": "ngx.components.UIUseVariable#UIUseVariable", "properties": { "varValue": { "mode": "SCRIPT", "value": "local.instanceId" } } },
            { "name": "requestPage", "className": "ngx.components.UIUseVariable#UIUseVariable", "properties": { "varValue": { "mode": "PLAIN", "value": "request/:instanceId" } } },
            { "name": "refresh", "className": "ngx.components.UIUseVariable#UIUseVariable", "properties": { "varValue": { "mode": "SCRIPT", "value": "local.entered" } } } ] } ] } ] } }
```
