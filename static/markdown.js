(function (global) {
  "use strict";

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function isSafeUrl(url) {
    var trimmed = String(url || "").trim();
    if (!trimmed) return false;
    if (/^(https?:\/\/|mailto:|tel:)/i.test(trimmed)) return true;
    if (/^(\/|#)/.test(trimmed)) return true;
    return false;
  }

  function renderInline(text) {
    var placeholders = [];
    var escaped = escapeHtml(text);

    // Código en línea: se protege antes de aplicar el resto de formatos.
    escaped = escaped.replace(/`([^`\n]+)`/g, function (_match, code) {
      var token = "\u0000" + placeholders.length + "\u0000";
      placeholders.push("<code>" + code + "</code>");
      return token;
    });

    // Enlaces [texto](url)
    escaped = escaped.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_match, label, url) {
      if (!isSafeUrl(url)) return label;
      var external = /^https?:\/\//i.test(url);
      return (
        '<a href="' +
        url +
        '"' +
        (external ? ' target="_blank" rel="noopener noreferrer"' : "") +
        ">" +
        label +
        "</a>"
      );
    });

    // Negrita
    escaped = escaped.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
    escaped = escaped.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");

    // Itálica
    escaped = escaped.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
    escaped = escaped.replace(/(^|[^_])_([^_\n]+)_(?!_)/g, "$1<em>$2</em>");

    // Resaltado ==texto==
    escaped = escaped.replace(/(^|[^=])==([^=\n]+)==(?!=)/g, "$1<mark>$2</mark>");

    // Restaurar código en línea
    escaped = escaped.replace(/\u0000(\d+)\u0000/g, function (_match, index) {
      return placeholders[Number(index)] || "";
    });

    return escaped;
  }

  function splitTableRow(line) {
    var trimmed = String(line).trim();
    if (trimmed.charAt(0) === "|") trimmed = trimmed.slice(1);
    if (trimmed.charAt(trimmed.length - 1) === "|") trimmed = trimmed.slice(0, -1);
    return trimmed.split("|").map(function (cell) {
      return cell.trim();
    });
  }

  function isTableSeparator(line) {
    if (!line || line.indexOf("|") === -1 && line.indexOf("-") === -1) return false;
    var trimmed = String(line).trim();
    if (trimmed.indexOf("-") === -1) return false;
    return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(trimmed);
  }

  function renderMarkdown(markdown) {
    var input = String(markdown == null ? "" : markdown).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    var lines = input.split("\n");
    var out = [];
    var i = 0;

    while (i < lines.length) {
      var line = lines[i];

      // Bloque de código con ```
      if (/^\s*```/.test(line)) {
        var codeLines = [];
        i++;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        out.push("<pre><code>" + escapeHtml(codeLines.join("\n")) + "</code></pre>");
        continue;
      }

      if (/^\s*$/.test(line)) {
        i++;
        continue;
      }

      // Encabezados
      var heading = line.match(/^(#{1,6})\s+(.*)$/);
      if (heading) {
        var level = heading[1].length;
        out.push("<h" + level + ">" + renderInline(heading[2].trim()) + "</h" + level + ">");
        i++;
        continue;
      }

      // Línea horizontal
      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
        out.push("<hr>");
        i++;
        continue;
      }

      // Cita (blockquote)
      if (/^\s*>\s?/.test(line)) {
        var quoteLines = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
          i++;
        }
        out.push("<blockquote>" + renderMarkdown(quoteLines.join("\n")) + "</blockquote>");
        continue;
      }

      // Tabla
      if (line.indexOf("|") !== -1 && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
        var headers = splitTableRow(line);
        i += 2;
        var rows = [];
        while (i < lines.length && lines[i].indexOf("|") !== -1 && !/^\s*$/.test(lines[i])) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        var tableHtml = "<div class=\"table-wrap\"><table><thead><tr>";
        headers.forEach(function (cell) {
          tableHtml += "<th>" + renderInline(cell) + "</th>";
        });
        tableHtml += "</tr></thead><tbody>";
        rows.forEach(function (cells) {
          tableHtml += "<tr>";
          for (var c = 0; c < headers.length; c++) {
            tableHtml += "<td>" + renderInline(cells[c] || "") + "</td>";
          }
          tableHtml += "</tr>";
        });
        tableHtml += "</tbody></table></div>";
        out.push(tableHtml);
        continue;
      }

      // Lista no ordenada
      if (/^\s*[-*+]\s+/.test(line)) {
        var ulItems = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          ulItems.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
          i++;
        }
        out.push(
          "<ul>" +
            ulItems
              .map(function (item) {
                return "<li>" + renderInline(item) + "</li>";
              })
              .join("") +
            "</ul>",
        );
        continue;
      }

      // Lista ordenada
      if (/^\s*\d+[.)]\s+/.test(line)) {
        var olItems = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          olItems.push(lines[i].replace(/^\s*\d+[.)]\s+/, ""));
          i++;
        }
        out.push(
          "<ol>" +
            olItems
              .map(function (item) {
                return "<li>" + renderInline(item) + "</li>";
              })
              .join("") +
            "</ol>",
        );
        continue;
      }

      // Párrafo: une líneas consecutivas
      var paragraph = [line];
      i++;
      while (
        i < lines.length &&
        !/^\s*$/.test(lines[i]) &&
        !/^(#{1,6})\s+/.test(lines[i]) &&
        !/^\s*```/.test(lines[i]) &&
        !/^\s*>\s?/.test(lines[i]) &&
        !/^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*\d+[.)]\s+/.test(lines[i]) &&
        !/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(lines[i]) &&
        !(lines[i].indexOf("|") !== -1 && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        paragraph.push(lines[i]);
        i++;
      }
      out.push("<p>" + renderInline(paragraph.join(" ")) + "</p>");
    }

    return out.join("\n");
  }

  global.escapeHtml = escapeHtml;
  global.renderMarkdown = renderMarkdown;
})(typeof window !== "undefined" ? window : globalThis);
