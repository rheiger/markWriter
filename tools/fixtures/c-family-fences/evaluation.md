# C and C++ fences for evaluation

Unicode: café 🧪.  
This sentence follows a Markdown hard break.

## evaluation-c

```
#include <stdio.h>

_Static_assert(sizeof(char) == 1, "char occupies one byte");

int main(void) {
    fputs("sample\n", stdout);
    return 0;
}
```

## evaluation-cpp

- Example in a list

  ```
  #include <string>
  #include <vector>

  std::vector<std::string> weekdays() {
      return {"Monday", "Tuesday"};
  }
  ```

## evaluation-shared-stdio

> Example in a quote
>
> ```
> #include <stdio.h>
>
> int main(void) {
>     printf("%d\n", 23);
>     return 0;
> }
> ```

## evaluation-shared-array

```
int total(const int *values, int length) {
    int result = 0;
    for (int index = 0; index < length; ++index) {
        result += values[index];
    }
    return result;
}
```

## evaluation-comment-and-string

```
// A note about _Generic and std::vector.
const char *caption = "std::string";
```

[Example link](https://example.com/)