import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { create, props } from "@stylexjs/stylex";
import { Component, Fragment } from "react";
import type { ReactNode } from "react";
import { errorMessage } from "../../shared/error-message.ts";

interface TabBoundaryProps {
  readonly label: string;
  readonly onClose?: () => void;
  readonly children: ReactNode;
}

interface BoundaryState {
  readonly failed: boolean;
  readonly message: string;
  readonly attempt: number;
}

export class TabBoundary extends Component<TabBoundaryProps, BoundaryState> {
  override state: BoundaryState = {
    failed: false,
    message: "",
    attempt: 0,
  };

  static getDerivedStateFromError(error: unknown): Pick<BoundaryState, "failed" | "message"> {
    return {
      failed: true,
      message: errorMessage(error),
    };
  }

  private readonly handleReload = (): void => {
    this.setState((current) => ({
      failed: false,
      message: "",
      attempt: current.attempt + 1,
    }));
  };

  override render(): ReactNode {
    if (!this.state.failed) {
      return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
    }

    const { label, onClose } = this.props;

    return (
      <div role="alert" {...props(styles.root)}>
        <span {...props(intent.danger, styles.icon)}>
          <Icon name="triangle-alert" size="md" />
        </span>
        <p {...props(text.sm, styles.title)}>{label} encountered an error</p>
        {this.state.message !== "" && (
          <p {...props(text.sm, styles.message)}>{this.state.message}</p>
        )}
        <div {...props(styles.actions)}>
          <Button size="sm" variant="outline" onClick={this.handleReload}>
            Reload Tab
          </Button>
          {onClose !== undefined && (
            <Button size="sm" variant="ghost" onClick={onClose}>
              Close Tab
            </Button>
          )}
        </div>
      </div>
    );
  }
}

const styles = create({
  root: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: space.s2,
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    padding: space.s6,
    textAlign: "center",
  },
  icon: {
    color: role.contentAccent,
  },
  title: {
    margin: 0,
    maxWidth: 420,
    color: role.contentPrimary,
    fontWeight: type.weightMedium,
    overflowWrap: "break-word",
  },
  message: {
    margin: 0,
    maxWidth: 420,
    color: role.contentSecondary,
    overflowWrap: "break-word",
    textWrap: "pretty",
  },
  actions: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    marginBlockStart: space.s1,
  },
});
