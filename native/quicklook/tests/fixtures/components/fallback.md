# Unsupported components retain source

```plantuml
@startuml
component Gateway
Gateway --> Missing: UndeclaredEndpoint
@enduml
```

```plantuml
@startuml
component Gateway
!include https://127.0.0.1:9/offline-sentinel.puml
@enduml
```

```plantuml
@startuml
component Gateway
class MixedType
Gateway --> MixedType: MixedDiagram
@enduml
```
