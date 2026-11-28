# Component acceptance

```plantuml
@startuml
component Client
component Gateway
component Store
Client --> Gateway: Calls
Gateway --> Store: Writes
@enduml
```

```plantuml
@startuml
component Client
Client --> Missing: Unresolved
@enduml
```

[Ordinary link](https://example.invalid/ordinary)
