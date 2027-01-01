import { Component } from 'react'

/** One broken page must not take the microphone, the conversation and the Stop button with it. */
export class Boundary extends Component {
  state = { error: null }
  static getDerivedStateFromError(error) {
    return { error }
  }
  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className="al-card" role="alert">
        <h3>This page did not open</h3>
        <p>{error.message}</p>
        <button onClick={() => window.location.reload()}>Load it again</button>
      </div>
    )
  }
}
