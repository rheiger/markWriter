# C and C++ fences for tuning

Unicode: café 🧪.  
This sentence follows a Markdown hard break.

## c-stdio

```
#include <stdio.h>
#include <stdint.h>

#define kind(value) _Generic((value), int: "int", default: "other")

int main(void) {
    int32_t count = 12;
    printf("%s: %d\n", kind(count), (int)count);
    return 0;
}
```

## cpp-standard-library

```
#include <iostream>
#include <vector>

int main() {
    const std::vector<int> counts{4, 8, 15};
    std::cout << counts.size() << '\n';
    return 0;
}
```

## cpp-template

```
template <typename T>
constexpr T square(T value) noexcept {
    return value * value;
}
```

## shared-function

```
int clamp_to_zero(int value) {
    return value < 0 ? 0 : value;
}
```

## short-expression

```
count = 2
```

## list-c-stdio

- Example in a list

  ```
  #include <stddef.h>

  void copy_weights(size_t count, const int *restrict source,
                    int *restrict destination) {
      for (size_t index = 0; index < count; ++index) {
          destination[index] = source[index];
      }
  }
  ```

## quote-cpp-standard-library

> Example in a quote
>
> ```
> #include <iostream>
> #include <string>
>
> int main() {
>     const std::string caption{"café"};
>     std::cout << caption << '\n';
>     return 0;
> }
> ```

## explicit-c

```c
int clamp_to_zero(int value) {
    return value < 0 ? 0 : value;
}
```

## explicit-cpp

```cpp
int clamp_to_zero(int value) {
    return value < 0 ? 0 : value;
}
```

## alias-c-plus-plus

```c++
template <typename T>
constexpr T square(T value) noexcept {
    return value * value;
}
```

## explicit-text

```text
#include <iostream>
#include <vector>

int main() {
    const std::vector<int> counts{4, 8, 15};
    std::cout << counts.size() << '\n';
    return 0;
}
```

## unknown-label

```unbundled-language
#include <stdio.h>
#include <stdint.h>

#define kind(value) _Generic((value), int: "int", default: "other")

int main(void) {
    int32_t count = 12;
    printf("%s: %d\n", kind(count), (int)count);
    return 0;
}
```

[Example link](https://example.com/)