# Component acceptance

```plantuml
@startuml
component Client
component Gateway
component Store
Gateway --> Client: Returns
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
