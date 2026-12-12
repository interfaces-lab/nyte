import ExpoModulesCore

public final class NyteTerminalModule: Module {
  public func definition() -> ModuleDefinition {
    Name("NyteTerminal")

    View(TerminalView.self) {
      Events("onInput", "onFit")

      Prop("typing") { (view: TerminalView, typing: Bool) in
        view.typing = typing
      }

      Prop("accepting") { (view: TerminalView, accepting: Bool) in
        view.accepting = accepting
      }

      Prop("fontSize") { (view: TerminalView, size: Double) in
        view.fontSize = CGFloat(size)
      }

      // The lane's frames arrive in order on the main queue, which these keep.
      AsyncFunction("restore") { (view: TerminalView, snapshot: Data) in
        view.restore(snapshot)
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

      AsyncFunction("focus") { (view: TerminalView) in
        view.focus()
      }.runOnQueue(.main)

      AsyncFunction("blur") { (view: TerminalView) in
        view.blur()
      }.runOnQueue(.main)
    }
  }
}
