const canvas = document.getElementById("canvas");
const cursorPosition = document.getElementById("cursor-position");
const editorStats = document.getElementById("editor-stats");
const editorMessage = document.getElementById("editor-message");
const setup = document.getElementById("canvas-setup");
const editor = document.getElementById("editor");
const sizeForm = document.getElementById("size-form");
const widthInput = document.getElementById("canvas-width");
const heightInput = document.getElementById("canvas-height");
const canvasSize = document.getElementById("canvas-size");
const brushCharacter = document.getElementById("brush-character");
const toolButtons = [...document.querySelectorAll("[data-tool]")];
const characterButtons = [...document.querySelectorAll("[data-character]")];
const artLibraryItems = document.getElementById("art-library-items");
let rows = 0;
let columns = 0;
let cells = [];
let tabStopCell = null;
let cursor = { row: 0, column: 0 };
let activeTool = "text";
let isPainting = false;
let activePointerTool = null;
let shapeStart = null;
let shapeEnd = null;
let keyboardShapeStart = null;
const artLibrary = [
    { name: "cat", art: [" /\\_/\\", "( o.o )", " > ^ <"].join("\n") },
    { name: "house", art: ["  /\\", " /  \\", "/____\\", "| [] |", "|____|"].join("\n") },
    { name: "tree", art: ["   *", "  ***", " *****", "*******", "   |"].join("\n") },
    { name: "rocket", art: ["  /\\", " |==|", " |==|", "/|__|\\", "  **"].join("\n") },
    { name: "flower", art: ["  @", " \\|/", "--*--", " /|\\", "  |"].join("\n") },
];

function getGridCell(target) {
    return target instanceof HTMLInputElement && target.classList.contains("grid-cell")
        ? target
        : null;
}

function getCellPosition(cell) {
    return {
        row: Number(cell.dataset.row),
        column: Number(cell.dataset.column),
    };
}

function getBrushCharacter() {
    return brushCharacter.value || "#";
}

function setBrushCharacter(character) {
    brushCharacter.value = character;
    characterButtons.forEach((button) => {
        button.setAttribute("aria-pressed", String(button.dataset.character === character));
    });
}

function buildGrid(width, height) {
    columns = width;
    rows = height;
    cells = [];
    cursor = { row: 0, column: 0 };
    canvas.replaceChildren();
    canvas.style.gridTemplateColumns = `repeat(${columns}, 32px)`;
    canvas.setAttribute("aria-label", `ASCII art canvas, ${columns} columns by ${rows} rows`);

    for (let row = 0; row < rows; row += 1) {
        const rowCells = [];

        for (let column = 0; column < columns; column += 1) {
            const cell = document.createElement("input");
            cell.className = "grid-cell";
            cell.type = "text";
            cell.maxLength = 1;
            cell.autocomplete = "off";
            cell.spellcheck = false;
            cell.setAttribute("aria-label", `Row ${row + 1}, column ${column + 1}`);
            cell.tabIndex = row === 0 && column === 0 ? 0 : -1;
            cell.dataset.row = String(row);
            cell.dataset.column = String(column);

            rowCells.push(cell);
            canvas.append(cell);
        }

        cells.push(rowCells);
    }

    tabStopCell = cells[0][0];
    canvasSize.textContent = `(${columns} × ${rows})`;
}

function getCanvasText() {
    const lines = cells.map((row) => row.map((cell) => cell.value).join("").replace(/ +$/, ""));

    while (lines.length > 0 && lines[lines.length - 1] === "") {
        lines.pop();
    }

    return lines.join("\n");
}

function focusCell(row, column) {
    const nextRow = Math.max(0, Math.min(rows - 1, row));
    const nextColumn = Math.max(0, Math.min(columns - 1, column));
    const nextCell = cells[nextRow][nextColumn];

    if (tabStopCell) {
        tabStopCell.tabIndex = -1;
    }

    nextCell.tabIndex = 0;
    tabStopCell = nextCell;
    cursor = { row: nextRow, column: nextColumn };
    nextCell.focus();
}

function drawLinePoints(start, end) {
    const points = [];
    let x = start.column;
    let y = start.row;
    const deltaX = Math.abs(end.column - start.column);
    const stepX = start.column < end.column ? 1 : -1;
    const deltaY = -Math.abs(end.row - start.row);
    const stepY = start.row < end.row ? 1 : -1;
    let error = deltaX + deltaY;

    while (true) {
        points.push({ row: y, column: x });
        if (x === end.column && y === end.row) {
            return points;
        }

        const doubledError = 2 * error;
        if (doubledError >= deltaY) {
            error += deltaY;
            x += stepX;
        }
        if (doubledError <= deltaX) {
            error += deltaX;
            y += stepY;
        }
    }
}

function drawRectanglePoints(start, end) {
    const top = Math.min(start.row, end.row);
    const bottom = Math.max(start.row, end.row);
    const left = Math.min(start.column, end.column);
    const right = Math.max(start.column, end.column);
    const points = [];

    for (let row = top; row <= bottom; row += 1) {
        for (let column = left; column <= right; column += 1) {
            if (row === top || row === bottom || column === left || column === right) {
                points.push({ row, column });
            }
        }
    }

    return points;
}

function getShapePoints(tool, start, end) {
    return tool === "line"
        ? drawLinePoints(start, end)
        : drawRectanglePoints(start, end);
}

function showShapePreview() {
    canvas.querySelectorAll(".is-preview").forEach((cell) => {
        cell.classList.remove("is-preview");
    });

    if (!shapeStart || !shapeEnd) {
        return;
    }

    getShapePoints(activeTool, shapeStart, shapeEnd).forEach(({ row, column }) => {
        cells[row][column].classList.add("is-preview");
    });
}

function drawShape(tool, start, end) {
    const character = getBrushCharacter();
    getShapePoints(tool, start, end).forEach(({ row, column }) => {
        cells[row][column].value = character;
    });
}

function fillArea(start) {
    const targetCharacter = cells[start.row][start.column].value;
    const replacementCharacter = getBrushCharacter();

    if (targetCharacter === replacementCharacter) {
        return;
    }

    const pending = [start];
    let index = 0;

    while (index < pending.length) {
        const point = pending[index];
        index += 1;

        if (point.row < 0 || point.row >= rows || point.column < 0 || point.column >= columns) {
            continue;
        }

        const cell = cells[point.row][point.column];
        if (cell.value !== targetCharacter) {
            continue;
        }

        cell.value = replacementCharacter;
        pending.push(
            { row: point.row - 1, column: point.column },
            { row: point.row + 1, column: point.column },
            { row: point.row, column: point.column - 1 },
            { row: point.row, column: point.column + 1 },
        );
    }
}

function drawOnCell(tool, position) {
    if (tool === "pencil") {
        cells[position.row][position.column].value = getBrushCharacter();
    } else if (tool === "eraser") {
        cells[position.row][position.column].value = "";
    } else if (tool === "fill") {
        fillArea(position);
    }
}

function insertArtwork(template) {
    const lines = template.art.split("\n");
    const artWidth = Math.max(...lines.map((line) => line.length));

    if (cursor.row + lines.length > rows || cursor.column + artWidth > columns) {
        editorMessage.textContent = "This design does not fit from the current cursor position.";
        return;
    }

    const overlapsArt = lines.some((line, row) => {
        return [...line].some((_, column) => {
            return cells[cursor.row + row][cursor.column + column].value !== "";
        });
    });

    if (overlapsArt && !window.confirm("This design will replace characters already in those cells. Continue?")) {
        return;
    }

    lines.forEach((line, row) => {
        [...line].forEach((character, column) => {
            cells[cursor.row + row][cursor.column + column].value = character;
        });
    });

    const lastLine = lines[lines.length - 1];
    focusCell(cursor.row + lines.length - 1, cursor.column + Math.max(0, lastLine.length - 1));
    updateEditorInfo();
    editorMessage.textContent = `${template.name} added to the canvas.`;
}

function renderArtLibrary() {
    artLibrary.forEach((template) => {
        const card = document.createElement("article");
        card.className = "art-template";

        const title = document.createElement("h3");
        title.textContent = template.name;

        const preview = document.createElement("pre");
        preview.textContent = template.art;

        const addButton = document.createElement("button");
        addButton.type = "button";
        addButton.textContent = "add to canvas";
        addButton.addEventListener("click", () => insertArtwork(template));

        card.append(title, preview, addButton);
        artLibraryItems.append(card);
    });
}

function selectTool(tool) {
    activeTool = tool;
    keyboardShapeStart = null;
    canvas.querySelectorAll(".is-shape-anchor").forEach((cell) => {
        cell.classList.remove("is-shape-anchor");
    });
    toolButtons.forEach((button) => {
        const selected = button.dataset.tool === tool;
        button.classList.toggle("is-active", selected);
        button.setAttribute("aria-pressed", String(selected));
    });

    if (tool === "text") {
        getGridCell(document.activeElement)?.select();
    }
}

function updateEditorInfo() {
    const activeCell = document.activeElement;
    const activeGridCell = getGridCell(activeCell);
    if (activeGridCell) {
        cursor = getCellPosition(activeGridCell);
    }
    const text = getCanvasText();
    const characterCount = cells.flat().filter((cell) => cell.value !== "").length;
    const lineCount = text ? text.split("\n").length : 1;

    cursorPosition.textContent = `line ${cursor.row + 1}, column ${cursor.column + 1}`;
    editorStats.textContent = `${characterCount} characters · ${lineCount} ${lineCount === 1 ? "line" : "lines"}`;
    editorMessage.textContent = "";
}

sizeForm.addEventListener("submit", (event) => {
    event.preventDefault();

    if (!sizeForm.reportValidity()) {
        return;
    }

    buildGrid(Number(widthInput.value), Number(heightInput.value));
    setup.hidden = true;
    editor.hidden = false;
    focusCell(0, 0);
    updateEditorInfo();
});

function downloadText() {
    const file = new Blob([getCanvasText()], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");

    link.href = url;
    link.download = "ascii-art.txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    editorMessage.textContent = "Text file downloaded.";
}

toolButtons.forEach((button) => {
    button.addEventListener("click", () => selectTool(button.dataset.tool));
});

characterButtons.forEach((button) => {
    button.addEventListener("click", () => setBrushCharacter(button.dataset.character));
});

brushCharacter.addEventListener("input", () => {
    characterButtons.forEach((button) => {
        button.setAttribute("aria-pressed", String(button.dataset.character === brushCharacter.value));
    });
});

canvas.addEventListener("focusin", (event) => {
    const cell = getGridCell(event.target);
    if (cell) {
        if (tabStopCell && tabStopCell !== event.target) {
            tabStopCell.tabIndex = -1;
        }

        cell.tabIndex = 0;
        tabStopCell = cell;
        cell.select();
    }

    updateEditorInfo();
});
canvas.addEventListener("click", (event) => {
    if (activeTool === "text") {
        getGridCell(event.target)?.select();
    }
});
canvas.addEventListener("input", (event) => {
    const cell = event.target;
    updateEditorInfo();

    if (cell instanceof HTMLInputElement && cell.value) {
        focusCell(Number(cell.dataset.row), Number(cell.dataset.column) + 1);
    }
});

canvas.addEventListener("keydown", (event) => {
    const cell = getGridCell(event.target);

    if (!cell) {
        return;
    }

    const { row, column } = getCellPosition(cell);
    const directions = {
        ArrowUp: [-1, 0],
        ArrowDown: [1, 0],
        ArrowLeft: [0, -1],
        ArrowRight: [0, 1],
    };

    if (activeTool !== "text" && event.key === " ") {
        event.preventDefault();
        const position = { row, column };

        if (activeTool === "line" || activeTool === "rectangle") {
            if (keyboardShapeStart) {
                drawShape(activeTool, keyboardShapeStart, position);
                keyboardShapeStart = null;
            } else {
                keyboardShapeStart = position;
                cell.classList.add("is-shape-anchor");
            }
        } else {
            drawOnCell(activeTool, position);
        }

        if (!keyboardShapeStart) {
            canvas.querySelectorAll(".is-shape-anchor").forEach((anchor) => {
                anchor.classList.remove("is-shape-anchor");
            });
        }
        updateEditorInfo();
    } else if (Object.hasOwn(directions, event.key)) {
        event.preventDefault();
        const [rowOffset, columnOffset] = directions[event.key];
        focusCell(row + rowOffset, column + columnOffset);
    } else if (event.key === "Enter") {
        event.preventDefault();
        focusCell(row + 1, column);
    } else if (event.key === "Backspace" && cell.value === "") {
        if (column > 0) {
            focusCell(row, column - 1);
        } else if (row > 0) {
            focusCell(row - 1, columns - 1);
        }
    } else if (event.key === "Tab") {
        const nextIndex = row * columns + column + (event.shiftKey ? -1 : 1);

        if (nextIndex >= 0 && nextIndex < rows * columns) {
            event.preventDefault();
            focusCell(Math.floor(nextIndex / columns), nextIndex % columns);
        }
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        downloadText();
    }
});

canvas.addEventListener("pointerdown", (event) => {
    const cell = getGridCell(event.target);
    const isRightClick = event.button === 2;
    if (!cell || (!isRightClick && event.button !== 0) || (!isRightClick && activeTool === "text")) {
        return;
    }

    event.preventDefault();
    const position = getCellPosition(cell);
    focusCell(position.row, position.column);
    const pointerTool = isRightClick ? "eraser" : activeTool;

    if (pointerTool === "pencil" || pointerTool === "eraser") {
        isPainting = true;
        activePointerTool = pointerTool;
        drawOnCell(pointerTool, position);
        updateEditorInfo();
    } else if (pointerTool === "fill") {
        drawOnCell(pointerTool, position);
        updateEditorInfo();
    } else {
        shapeStart = position;
        shapeEnd = position;
        showShapePreview();
    }
});

canvas.addEventListener("contextmenu", (event) => {
    if (getGridCell(event.target)) {
        event.preventDefault();
    }
});

canvas.addEventListener("pointermove", (event) => {
    const cell = getGridCell(event.target);
    if (!cell) {
        return;
    }

    const position = getCellPosition(cell);
    if (isPainting && activePointerTool) {
        drawOnCell(activePointerTool, position);
    } else if (shapeStart) {
        shapeEnd = position;
        showShapePreview();
    }
});

window.addEventListener("pointerup", () => {
    if (shapeStart && shapeEnd) {
        drawShape(activeTool, shapeStart, shapeEnd);
        shapeStart = null;
        shapeEnd = null;
        showShapePreview();
        updateEditorInfo();
    } else if (isPainting) {
        updateEditorInfo();
    }

    isPainting = false;
    activePointerTool = null;
});

canvas.addEventListener("paste", (event) => {
    const cell = getGridCell(event.target);
    const pastedText = event.clipboardData?.getData("text/plain");

    if (!cell || pastedText === undefined) {
        return;
    }

    event.preventDefault();
    let row = Number(cell.dataset.row);
    let column = Number(cell.dataset.column);

    for (const character of pastedText) {
        if (character === "\r") {
            continue;
        }

        if (character === "\n") {
            row += 1;
            column = 0;
        } else {
            if (column === columns) {
                row += 1;
                column = 0;
            }

            if (row >= rows || column >= columns) {
                break;
            }

            cells[row][column].value = character;
            column += 1;
        }
    }

    focusCell(Math.min(row, rows - 1), Math.min(column, columns - 1));
    updateEditorInfo();
});

document.getElementById("copy-btn").addEventListener("click", async () => {
    const text = getCanvasText();

    if (!text) {
        editorMessage.textContent = "There is no text to copy yet.";
        return;
    }

    try {
        await navigator.clipboard.writeText(text);
        editorMessage.textContent = "Text copied to clipboard.";
    } catch {
        editorMessage.textContent = "Could not copy text. Check your browser's clipboard permissions.";
    }
});

document.getElementById("download-btn").addEventListener("click", downloadText);

document.getElementById("clear-btn").addEventListener("click", () => {
    if (!getCanvasText() || !window.confirm("Clear all text from the canvas?")) {
        return;
    }

    cells.flat().forEach((cell) => {
        cell.value = "";
    });
    canvas.querySelectorAll(".is-preview, .is-shape-anchor").forEach((cell) => {
        cell.classList.remove("is-preview", "is-shape-anchor");
    });

    focusCell(0, 0);
    updateEditorInfo();
    editorMessage.textContent = "Canvas cleared.";
});

document.getElementById("change-size-btn").addEventListener("click", () => {
    if (getCanvasText() && !window.confirm("Changing the canvas size will discard your current art. Continue?")) {
        return;
    }

    widthInput.value = String(columns);
    heightInput.value = String(rows);
    editor.hidden = true;
    setup.hidden = false;
    widthInput.focus();
});

renderArtLibrary();
updateEditorInfo();
