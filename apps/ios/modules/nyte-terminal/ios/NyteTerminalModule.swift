import ExpoModulesCore

public final class NyteTerminalModule: Module {
  public func definition() -> ModuleDefinition {
    Name("NyteTerminal")

    View(TerminalView.self) {
      Events("onInput", "onFit", "onTitle")

      Prop("typing") { (view: TerminalView, typing: Bool) in
        view.typing = typing
      }

      Prop("accepting") { (view: TerminalView, accepting: Bool) in
        view.accepting = accepting
      }

      Prop("fontSize") { (view: TerminalView, size: Double) in
        view.fontSize = CGFloat(size)
      }

      Prop("preview") { (view: TerminalView, preview: Bool) in
        view.preview = preview
      }

      Prop("topInset") { (view: TerminalView, inset: Double) in
        view.topInset = CGFloat(inset)
      }

      Prop("bottomInset") { (view: TerminalView, inset: Double) in
        view.bottomInset = CGFloat(inset)
      }

      Prop("colors") { (view: TerminalView, colors: [String]) in
        view.colors = TerminalColors(colors)
      }

      AsyncFunction("restore") { (view: TerminalView, snapshot: Data, size: Int) in
        view.restore(snapshot, size: size)
      }.runOnQueue(.main)

      AsyncFunction("backfill") { (view: TerminalView, bytes: Data) in
        view.backfill(bytes)
      }.runOnQueue(.main)

      AsyncFunction("write") { (view: TerminalView, bytes: Data) in
        view.write(bytes)
      }.runOnQueue(.main)

      AsyncFunction("resize") { (view: TerminalView, columns: Int, rows: Int) in
        view.resize(columns: columns, rows: rows)
      }.runOnQueue(.main)

      AsyncFunction("text") { (view: TerminalView) -> String in
        view.text()
      }.runOnQueue(.main)

      AsyncFunction("showText") { (view: TerminalView) in
        view.showText()
      }.runOnQueue(.main)

      AsyncFunction("focus") { (view: TerminalView) in
        view.focus()
      }.runOnQueue(.main)

      AsyncFunction("blur") { (view: TerminalView) in
        view.blur()
      }.runOnQueue(.main)
    }
  }
}
