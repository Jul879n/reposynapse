module example.com/app

go 1.21

require github.com/pkg/errors v0.9.1

require (
	example.com/lib v0.0.0
	github.com/stretchr/testify v1.8.0 // indirect
	golang.org/x/text v0.3.7
	// comentario
)

replace example.com/lib => ./lib
