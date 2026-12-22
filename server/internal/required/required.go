package required

import (
	"fmt"
	"reflect"
	"strings"
)

func Check(options any) error {
	value := reflect.ValueOf(options)
	var missing []string
	for field, given := range value.Fields() {
		if field.Name != "Optional" && given.IsZero() {
			missing = append(missing, field.Name)
		}
	}
	if missing == nil {
		return nil
	}
	return fmt.Errorf("%s is missing %s", value.Type(), strings.Join(missing, ", "))
}
