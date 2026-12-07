# Call an HTTP API from a page

Read when: Call an HTTP API from a page. Summary: `convertigo://guides/yaml-editing`.
Previous: `convertigo://guides/yaml-editing/ngx-page`. Next: `convertigo://guides/yaml-editing/reload`.

---

## Call an HTTP API from a page
A template has no HTTP connector or sequence to copy: use these shapes, with your names, host and fields. Each `<p>` is a new priority, unique in the project: the time in ms plus a counter (`python3 -c "import time; b=int(time.time()*1000); print(*range(b, b+30))"`).

1. The connector `_c8oProject/connectors/<cnApi>.yaml`, and its line in `c8oProject.yaml` among the connectors: `  ↓<cnApi> [connectors.HttpConnector]: 🗏 connectors/<cnApi>.yaml`.
   ```yaml
   baseDir: /items
   https: true
   port: 443
   server: api.example.com
   ↓getItem [transactions.JsonHttpTransaction]: 
     subDir: /{id}
     ↓id [variables.RequestableHttpVariable-<p>]: 
       httpName: id
   ```
   `server` is the host alone; the path is `baseDir` then `subDir`. `{id}` in `subDir` puts the variable in the path; another variable goes in the query string as `<httpName>=<value>`. The answer of a JSON transaction is the element `object` (a JSON object) under `document`: the copy below keeps `./document/object`.
2. The sequence `_c8oProject/sequences/<seqName>.yaml`, its line after the connectors' (`  ↓<seqName> [sequences.GenericSequence]: 🗏 sequences/<seqName>.yaml`), calls the transaction and copies its answer:
   ```yaml
   ↓callApi [steps.TransactionStep-<p1>]: 
     sourceTransaction: <Project>.<cnApi>.getItem
     ↓id [variables.StepVariable-<p>]: 
   ↓copyAnswer [steps.XMLCopyStep-<p>]: 
     sourceDefinition: 
       - xmlizable: 
         - ↑classname: com.twinsoft.convertigo.beans.common.XMLVector
         - com.twinsoft.convertigo.beans.common.XMLVector: 
           - java.lang.String: 
             - ↑value: <p1>
           - java.lang.String: 
             - ↑value: ./document/object
   ↓id [variables.RequestableVariable-<p>]: 
   ```
   The step variable passes the same-name sequence variable; the page reads `out.object`. Prove it with `requestable-execute` first.
3. A one-page app edits the template's `_c8oProject/mobilePages/Page.yaml` under `↓Content` (indent 2): an input bound to a page local, a button that calls the sequence, the answer once there:
   ```yaml
   ↓QueryInput [ngx.components.UIDynamicElement-<p>]: 
     beanData: |
       '{
        "ionBean": "Input",
        "DoubleBinding": "source:{\"filter\":\"Local\",\"project\":\"<Project>\",\"input\":\"\",\"model\":{\"data\":[{\"localObject\":\"local\"}],\"path\":\"?.query\",\"prefix\":\"\",\"suffix\":\"\",\"custom\":\"\",\"useCustom\":false}}",
        "Label": "plain:<Field label>",
        "LabelPlacement": "plain:stacked"
       }'
     tagName: ion-input
   ↓SubmitButton [ngx.components.UIDynamicElement-<p>]: 
     beanData: '{"ionBean":"Button"}'
     tagName: ion-button
     ↓Text [ngx.components.UIText-<p>]: 
       textValue: 
         - xmlizable: 
           - ↑classname: com.twinsoft.convertigo.beans.ngx.components.MobileSmartSourceType
           - MobileSmartSourceType: plain:<Button label>
     ↓OnClick [ngx.components.UIControlEvent-<p>]: 
       ↓CallApi [ngx.components.UIDynamicAction-<p>]: 
         beanData: '{"ionBean":"CallSequenceAction","requestable":"plain:<Project>.<seqName>"}'
         ↓id [ngx.components.UIControlVariable-<p>]: 
           varValue: 
             - xmlizable: 
               - ↑classname: com.twinsoft.convertigo.beans.ngx.components.MobileSmartSourceType
               - MobileSmartSourceType: source:{"filter":"Local","project":"<Project>","input":"","model":{"data":[{"localObject":"local"}],"path":"?.query","prefix":"","suffix":"","custom":"","useCustom":false}}
         ↓StoreAnswer [ngx.components.UIDynamicAction-<p>]: 
           beanData: |
             '{
              "ionBean": "SetLocalAction",
              "Property": "plain:answer",
              "Value": "script:(((out || {}).object || {}).name || '''')"
             }'
   ↓AnswerIf [ngx.components.UIControlDirective-<p>]: 
     directiveExpression: '!!local?.answer'
     directiveName: If
     ↓AnswerText [ngx.components.UIText-<p>]: 
       textValue: 
         - xmlizable: 
           - ↑classname: com.twinsoft.convertigo.beans.ngx.components.MobileSmartSourceType
           - MobileSmartSourceType: source:{"filter":"Local","project":"<Project>","input":"","model":{"data":[{"localObject":"local"}],"path":"?.answer","prefix":"","suffix":"","custom":"","useCustom":false}}
   ```
   - The `UIControlVariable` is named as the sequence variable. An action reading `out` is a child of the `CallSequenceAction` (it runs after the answer), never its sibling.
   - Other Input properties sit beside `Label`: `"Type": "plain:number"`, `"Placeholder": "plain:<hint>"`.
   - In `beanData`, a JavaScript `'` is written `''` (`''''` is the empty string); a `source:` JSON inside a JSON string escapes its quotes, as above.
   - To check the input first: an `IfAction` (`"condition":"script:<test of this.local>"`) holding the call; `"negate":"plain:true"` for the other case.
